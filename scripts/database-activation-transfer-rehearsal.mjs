// Disposable activation rehearsal: hold the coordinator gate across both child writers.
// No production connection or pointer mutation.
import pg from 'pg';
import {randomInt,createHash} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareHandoffRecord} from './database-handoff-record.mjs';
import {appendHandoffStage,recordHandoffClosure,inspectHandoffClosure} from './database-handoff-lifecycle.mjs';
import {assertGateOwner,HANDOFF_CLASS} from './database-handoff-gate.mjs';
import {rehearseChildWriter} from './database-handoff-child-writer.mjs';
export async function rehearseActivationTransfer(connection,binding,{failCandidate=false,retainJournal=false,verifyReadiness=false,wrongCandidate=false,protectedStage,rollbackReleaseDigest}={}){
 const url=new URL(connection);
 if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/hardware_pos_ci'||!['postgres:','postgresql:'].includes(url.protocol)||url.search||url.hash)throw Error('Disposable CI database required.');
 if(!['releaseDigest','runtimeDigest','maintenanceDigest'].every(k=>typeof binding?.[k]==='string'&&/^[a-f0-9]{64}$/.test(binding[k])))throw Error('Verified fixture binding required.');
 if(typeof retainJournal!=='boolean'||typeof failCandidate!=='boolean'||typeof verifyReadiness!=='boolean'||typeof wrongCandidate!=='boolean'||(wrongCandidate&&(!verifyReadiness||failCandidate)))throw Error('Invalid rehearsal options.');
 if(protectedStage!==undefined&&(typeof protectedStage!=='function'||process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||connection!=='postgresql://postgres@127.0.0.1:55432/hardware_pos_ci'||!verifyReadiness||!wrongCandidate||typeof rollbackReleaseDigest!=='string'||!/^[a-f0-9]{64}$/.test(rollbackReleaseDigest)||rollbackReleaseDigest===binding.releaseDigest))throw Error('Native protected rollback CI fixture required.');
 // Only allocate a disposable journal, never accept an installed control path.
 const journal=retainJournal?await mkdtemp(join(tmpdir(),'ars-activation-rehearsal-')):null;
 if(journal)await prepareHandoffRecord(journal,binding,'PREPARE HANDOFF');
 const stage=async(phase,evidence)=>{
  if(journal)await appendHandoffStage(journal,phase,createHash('sha256').update(JSON.stringify({phase,binding,evidence})).digest('hex'),'RECORD REHEARSAL STAGE');
 };
 const ids=new Set();while(ids.size<3)ids.add(randomInt(10,2147483647));
 const [gateId,writerId,fenceId]=ids;
 const options={connectionString:url.toString(),connectionTimeoutMillis:5000,query_timeout:5000,options:'-c default_transaction_read_only=on'};
 const coordinator=new pg.Client(options),rival=new pg.Client(options);
 let lost=false;
 for(const c of [coordinator,rival])c.on('error',()=>{lost=true;});
 try{
  await coordinator.connect();await rival.connect();
  const identity=async c=>(await c.query("SELECT current_database() AS database,pg_backend_pid() AS pid,backend_start::text AS started,system_identifier::text AS cluster,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid FROM pg_stat_activity,pg_control_system() WHERE pid=pg_backend_pid()")).rows[0];
  const owner=await identity(coordinator),other=await identity(rival);
  if(owner?.database!=='hardware_pos_ci'||other?.database!==owner.database||other.cluster!==owner.cluster||other.oid!==owner.oid||other.pid===owner.pid)throw Error('Fixture identity mismatch.');
  const lock=async(c,id)=>(await c.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id])).rows[0]?.acquired===true;
  for(const id of [gateId,writerId,fenceId])if(!await lock(coordinator,id))throw Error('Initial maintenance protection unavailable.');
  const assertCoordinatorLeases=async()=>{
   for(const lockId of [gateId,writerId,fenceId])await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId});
  };
  const releaseWriterLeases=async()=>{
   await assertCoordinatorLeases();
   for(const id of [fenceId,writerId]){
    if((await coordinator.query('SELECT pg_advisory_unlock($1::integer,$2::integer) AS released',[HANDOFF_CLASS,id])).rows[0]?.released!==true)throw Error('Coordinator lease release failed.');
    await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:gateId});
   }
  };
  const check=async()=>{
   if(lost)throw Error('Fixture connection lost.');
   await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:gateId});
   if(await lock(rival,gateId))throw Error('Rival acquired gate.');
   if(lost)throw Error('Fixture connection lost.');
  };
  // A queued independent contender must remain blocked throughout both transfers.
  const observer=new pg.Client(protectedStage?{...options,query_timeout:0}:options);
  observer.on('error',()=>{lost=true;});
  let queued;
  const readinessResults={};
  try{
   await observer.connect();
   const waiting=await identity(observer);
   if(waiting.cluster!==owner.cluster||waiting.oid!==owner.oid||waiting.pid===owner.pid||waiting.pid===other.pid)throw Error('Observer identity mismatch.');
   let acquired=false,failed=false;
   queued=observer.query('SELECT pg_advisory_lock($1::integer,$2::integer)',[HANDOFF_CLASS,gateId]).then(()=>{acquired=true;},()=>{failed=true;});
   const assertWaiting=async()=>{
    const r=await coordinator.query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND pid=$3::integer AND mode='ExclusiveLock' AND NOT granted) AS waiting",[HANDOFF_CLASS,gateId,waiting.pid]);
    if(acquired||failed||lost||r.rows[0]?.waiting!==true)throw Error('Queued gate exclusion not observed.');
   };
   // Wait for PostgreSQL to register the contender, rather than assuming IPC timing.
   let registered=false;
   for(let attempt=0;attempt<100;attempt++){
    try{await assertWaiting();registered=true;break;}catch(e){if(acquired||failed||lost)throw e;await new Promise(resolve=>setTimeout(resolve,10));}
   }
   if(!registered)throw Error('Queued contender not registered.');
   await check();
  await assertCoordinatorLeases();
  await stage('verified',{gateObserved:true,queuedContenderObserved:true,coordinatorWriterAndFenceHeld:true});
  await check();
  await assertWaiting();
  const nativeStage=async(phase,evidence)=>{
   if(!protectedStage)return;
   await assertCoordinatorLeases();await check();await assertWaiting();
   await protectedStage(phase,Object.freeze({...evidence}));
   await assertCoordinatorLeases();await check();await assertWaiting();
  };
  for(const purpose of ['candidate','rollback']){
   const expected=purpose==='candidate'?'1.0.1':'1.0.0';
   const mismatch=wrongCandidate&&purpose==='candidate';
   await assertCoordinatorLeases();
   const selectedBinding={...binding,releaseDigest:protectedStage&&purpose==='rollback'?rollbackReleaseDigest:binding.releaseDigest,purpose};
   await nativeStage(purpose+'-selected',{expected,releaseDigest:selectedBinding.releaseDigest});
   let authenticatedTransfer=false;
   const beforeTransfer=async()=>{
    if(authenticatedTransfer)throw Error('Transfer callback repeated.');
    await check();await assertWaiting();await releaseWriterLeases();
    await check();await assertWaiting();authenticatedTransfer=true;
   };
   const result=await rehearseChildWriter(coordinator,url.toString(),{gateId,writerId,fenceId},selectedBinding,{beforeTransfer,failAfterAcquisition:failCandidate&&purpose==='candidate',...(verifyReadiness?{readiness:{expected,actual:mismatch?'9.9.9':expected}}:{})});
   if(!authenticatedTransfer)throw Error('Authenticated coordinator transfer not observed.');
   if(verifyReadiness){
    if(result.readinessVerified!==!mismatch||result.readinessMismatchObserved!==mismatch)throw Error('Unexpected protected readiness result.');
    readinessResults[purpose]=result.readinessVerified;
   }
   if(failCandidate&&purpose==='candidate'&&result.forcedFailureObserved!==true)throw Error('Candidate failure was not observed.');
   if(result.childHeldWriterAndFence!==true||result.authorizationVerified!==true||result.liveStartupAllowed!==false)throw Error('Fixture writer transfer failed.');
   await check();
   await assertWaiting();
   // Reacquire both child leases and retain them until the next authenticated transfer.
   for(const id of [writerId,fenceId]){
    let released=false;
    for(let attempt=0;attempt<100;attempt++){
     if(await lock(coordinator,id)){released=true;break;}
     await check();
     await assertWaiting();
     await new Promise(resolve=>setTimeout(resolve,25));
    }
    if(!released)throw Error('Child lease remains held.');
    await assertGateOwner(coordinator,owner,{lockClass:HANDOFF_CLASS,lockId:id});
   }
   await assertCoordinatorLeases();
   await nativeStage(purpose+'-returned',{readinessVerified:result.readinessVerified,readinessMismatchObserved:result.readinessMismatchObserved});
   if(purpose==='candidate'){
    await stage('switch-rehearsed',result);
    if(!failCandidate&&!wrongCandidate)await stage('candidate-verified',result);
   }else await stage('rollback-rehearsed',result);
   await check();
   await assertWaiting();
  }
  await check();
  await assertWaiting();
  // Release coordinator-held writer and fence only at the final boundary.
  await releaseWriterLeases();
  await check();await assertWaiting();
  // Release the gate last; the queued contender must then acquire.
  if((await coordinator.query('SELECT pg_advisory_unlock($1::integer,$2::integer) AS released',[HANDOFF_CLASS,gateId])).rows[0]?.released!==true)throw Error('Coordinator gate release failed.');
  await queued;
  if(!acquired||failed||lost)throw Error('Queued contender did not acquire after release.');
  await assertGateOwner(observer,waiting,{lockClass:HANDOFF_CLASS,lockId:gateId});
  }finally{await observer.end();if(queued)await queued;}
  if(journal){
   await stage('completed-rehearsal',{gateObservedAcrossTransitions:true,contenderAcquiredAfterRelease:true,coordinatorLeasesRetainedUntilAuthenticatedTransfer:true,coordinatorLeasesReacquiredAfterChildExit:true});
   await recordHandoffClosure(journal,'RECORD REHEARSAL CLOSURE');
   if((await inspectHandoffClosure(journal)).state!=='closure-matched')throw Error('Rehearsal closure could not be verified.');
  }
  return {...(verifyReadiness?{protectedReadiness:readinessResults,candidateReadinessMismatchObserved:wrongCandidate}:{}),...(journal?{rehearsalJournal:journal,journalClosureVerified:true}:{}),coordinatorLeasesRetainedUntilAuthenticatedTransfer:true,coordinatorLeasesReacquiredAfterChildExit:true,candidateWriterRehearsed:true,rollbackWriterRehearsed:true,...(failCandidate?{candidateFailureObserved:true}:{}),gateObservedAcrossTransitions:true,liveStartupAllowed:false,activationAllowed:false,continuousExclusionVerified:false};
 }catch(error){
  // Keep interrupted evidence for inspection; never publish a success closure.
  if(journal)throw new Error('Activation rehearsal incomplete; journal retained at '+journal,{cause:error});
  throw error;
 }finally{await Promise.allSettled([rival.end(),coordinator.end()]);}
}
