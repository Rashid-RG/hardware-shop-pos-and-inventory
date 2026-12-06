// Disposable-only process-bound writer rehearsal. No production startup or writes.
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHandoffAuthorization} from './database-handoff-authorization.mjs';
import {assertGateOwner,HANDOFF_CLASS} from './database-handoff-gate.mjs';
import {waitForInstalledRelease} from './verify-installed-release-readiness.mjs';
const fixture=fileURLToPath(new URL('./database-handoff-writer-child.mjs',import.meta.url));
export async function rehearseChildWriter(coordinator,connection,keys,binding,{failAfterAcquisition=false,readiness,beforeTransfer}={}){
 if(beforeTransfer!==undefined&&typeof beforeTransfer!=='function')throw Error('Invalid rehearsal transfer callback.');
 if(readiness!==undefined&&(!readiness||!['actual','expected'].every(k=>typeof readiness[k]==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+$/.test(readiness[k]))))throw Error('Invalid readiness fixture binding.');
 const u=new URL(connection);
 if(!['localhost','127.0.0.1'].includes(u.hostname)||u.pathname!=='/hardware_pos_ci'||!['postgres:','postgresql:'].includes(u.protocol)||u.search||u.hash)throw Error('Disposable database required.');
 const ids=[keys?.gateId,keys?.writerId,keys?.fenceId];
 if(!ids.every(n=>Number.isInteger(n)&&n>=10&&n<=2147483647)||new Set(ids).size!==3)throw Error('Disposable keys required.');
 const r=await coordinator.query("SELECT current_database() AS database,pg_backend_pid() AS pid,backend_start::text AS started,system_identifier::text AS cluster,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid FROM pg_stat_activity,pg_control_system() WHERE pid=pg_backend_pid()");
 const owner=r.rows[0];
 if(r.rows.length!==1||owner.database!=='hardware_pos_ci')throw Error('Disposable coordinator required.');
 await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:keys.gateId});
 const child=fork(fixture,[],{execArgv:[],stdio:['ignore','ignore','ignore','ipc'],env:{PATH:process.env.PATH??'',SystemRoot:process.env.SystemRoot??''}});
 let grant,timer;
 const exited=new Promise(resolve=>child.once('close',resolve));
 let closed=false;
 child.once('close',()=>{closed=true;});
 // Register immediately: fork can fail before a challenge is issued.
 child.on('error',()=>{});
 try{
  grant=createHandoffAuthorization({...binding,candidatePid:child.pid},{ttlMs:10000});
  return await new Promise((resolve,reject)=>{
   let phase='proof',settled=false,readinessVerified=false,readinessMismatchObserved=false;
   const finish=(e,v)=>{if(settled)return;settled=true;clearTimeout(timer);e?reject(e):resolve(v);};
   timer=setTimeout(()=>finish(Error('Writer fixture timed out.')),15000);
   child.on('error',()=>finish(Error('Writer fixture failed.')));
   child.on('exit',(code,signal)=>{
    const forcedFailure=phase==='forced-failure'&&signal==='SIGKILL';
    const cleanExit=code===0&&phase==='released';
    finish(forcedFailure||cleanExit?null:Error('Writer fixture exited early.'),{
     state:'child-writer-rehearsed',authorizationVerified:true,childHeldWriterAndFence:true,
     liveStartupAllowed:false,recoveryAllowed:false,...(forcedFailure?{forcedFailureObserved:true}:{}),...(readiness?{readinessVerified,readinessMismatchObserved}:{})
    });
   });
   const send=m=>child.send(m,e=>{if(e)finish(Error('IPC failed.'));});
   child.on('message',async m=>{
    try{
     if(settled||m?.schema!==1)throw Error('Invalid message.');
     if(phase==='proof'&&m.type==='proof'&&grant.consume(m.token,m.binding)){
      phase='holding';
      await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:keys.gateId});
      if(beforeTransfer){
       // Only release coordinator-held fixture leases after the private child proof.
       await beforeTransfer();
       await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:keys.gateId});
       if(settled||!child.connected||child.exitCode!==null||child.signalCode!==null)throw Error('Child unavailable before transfer.');
      }
      send({schema:1,type:'accepted',connection:u.toString(),keys,owner,...(readiness?{readinessVersion:readiness.actual}:{})});
     }else if(phase==='holding'&&m.type==='holding'){
      phase='verifying';
      if(m.owner?.pid===owner.pid||m.owner?.cluster!==owner.cluster||m.owner?.oid!==owner.oid)throw Error('Child database identity mismatch.');
      for(const lockId of [keys.writerId,keys.fenceId])await assertGateOwner(coordinator,m.owner,{lockClass:HANDOFF_CLASS,lockId});
      await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:keys.gateId});
      if(readiness){
       if(!Number.isInteger(m.port)||m.port<1||m.port>65535)throw Error('Missing fixture readiness endpoint.');
       const assertActive=async()=>{
        if(settled||child.exitCode!==null||child.signalCode!==null||!child.connected)throw Error('Fixture process no longer active.');
        await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:keys.gateId});
        for(const lockId of [keys.writerId,keys.fenceId])await assertGateOwner(coordinator,m.owner,{lockClass:HANDOFF_CLASS,lockId});
       };
       try{
        await waitForInstalledRelease(readiness.expected,child.pid,{port:m.port,timeoutMs:3000,assertActive});
        readinessVerified=true;
       }catch(error){
        if(error.message!=='Readiness does not match the expected POS process and release.')throw error;
        readinessMismatchObserved=true;
       }
       await assertActive();
      }
      if(failAfterAcquisition){
       phase='forced-failure';
       if(!child.kill('SIGKILL'))throw Error('Could not terminate candidate fixture.');
      }else{
       phase='released';send({schema:1,type:'release'});
      }
     }else throw Error('Unexpected message.');
    }catch(e){finish(e);}
   });
   send({schema:1,type:'challenge',token:grant.token,binding:{...binding,candidatePid:child.pid}});
  });
 }finally{
  clearTimeout(timer);grant?.revoke();
  if(!closed){
   if(child.pid&&child.exitCode===null&&child.signalCode===null)child.kill();
   let cleanupTimer;
   try{await Promise.race([exited,new Promise((_,reject)=>{cleanupTimer=setTimeout(()=>reject(Error('Writer fixture termination unconfirmed.')),5000);})]);}
   finally{clearTimeout(cleanupTimer);}
  }
 }
}
