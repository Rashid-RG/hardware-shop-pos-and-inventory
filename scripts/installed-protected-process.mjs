// Private child transport shared by the installed Windows and Mint adapters.
// This transport does not select a release, remove a maintenance marker, or
// authorize production startup. The caller supplies trusted release and
// database observations. Installed mode requires a separately persisted attempt.
import {fork} from 'node:child_process';
import {retainProtectedSpawn} from './installed-process-recovery.mjs';
import {ProtectedChildTransportError} from './protected-child-transport-error.mjs';
import {createHash,randomBytes} from 'node:crypto';
import {open,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {verifyInstalledRelease,waitForInstalledRelease} from './verify-installed-release-readiness.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const versionOk=x=>typeof x==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(x);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const equalSession=(a,b)=>!!a&&!!b&&['pid','started','database','databaseOid'].every(k=>a[k]===b[k]);
async function executableDigest(path){
 const st=await lstat(path);
 if(!st.isFile()||st.size<1||st.size>256*1024*1024||!samePath(await realpath(path),path))throw Error('Invalid protected server executable.');
 const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const before=await file.stat();
  if(before.ino!==st.ino||before.dev!==st.dev||before.size!==st.size)throw Error('Protected server changed.');
  const hash=createHash('sha256');
  for await(const chunk of file.createReadStream({autoClose:false}))hash.update(chunk);
  const after=await file.stat(),current=await lstat(path);
  if([after,current].some(x=>!x.isFile()||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>x[k]!==before[k])))throw Error('Protected server changed.');
  return hash.digest('hex');
 }finally{await file.close();}
}
function inbox(child,signal){
 let queue=[],waiting,failed,exit;
 const fail=error=>{if(!failed)failed=error;if(waiting){const reject=waiting.reject;waiting=null;reject(failed);}};
 const message=raw=>{
  if(failed)return;
  if(waiting){const resolve=waiting.resolve;waiting=null;resolve(raw);}
  else if(queue.length<1)queue.push(raw);
  else fail(Error('Unexpected protected process message backlog.'));
 };
 child.on('message',message);
 child.once('error',error=>fail(new ProtectedChildTransportError('Protected process transport error.',error)));
 child.once('disconnect',()=>fail(new ProtectedChildTransportError('Protected process disconnected.')));
 const exited=new Promise(resolve=>child.once('exit',(code,signal)=>{exit={code,signal};fail(new ProtectedChildTransportError('Protected process exited.'));resolve(exit);}));
 const aborted=()=>{
  fail(Error('Protected process protection cancelled.'));
  // The exact private child must not continue after loss of the parent gate.
  // The receiver also watches the real gate; disconnect is not used as
  // termination proof. A later recovery must verify actual child exit.
  try{if(child.connected)child.disconnect();}catch{}
 };
 signal.addEventListener('abort',aborted,{once:true});
 if(signal.aborted)aborted();
 return {
  alive:()=>!failed&&!exit&&child.connected,
  failure:()=>failed,
  exit:()=>exit,
  exited,
  async receive(timeoutMs){
   if(failed)throw failed;
   if(waiting)throw Error('Concurrent protected process receive.');
   if(queue.length)return queue.shift();
   let timer;
   try{return await new Promise((resolve,reject)=>{
    waiting={resolve,reject};timer=setTimeout(()=>fail(new ProtectedChildTransportError('Protected process message timed out.')),timeoutMs);
   });}finally{clearTimeout(timer);}
  },
  async send(value){
   if(failed||!child.connected)throw failed||new ProtectedChildTransportError('Protected process disconnected.');
   await new Promise((resolve,reject)=>child.send(value,error=>error?reject(new ProtectedChildTransportError('Protected process send failed.',error)):resolve()));
   if(failed)throw failed;
  },
  close(){signal.removeEventListener('abort',aborted);child.off('message',message);}
 };
}
// Failure before an authenticated handle is returned must not erase a
// possibly running child. Only a real exit event is accepted as proof.
export class ProtectedChildExitUnconfirmedError extends Error {
 constructor(cause){super('Protected process authentication failed and shutdown is unconfirmed.',{cause});this.name='ProtectedChildExitUnconfirmedError';}
}
export async function launchProtectedProcess({project,version,digest,serverDigest,environment,expected,scope,observeSession,verifyRelease,onSpawn=async()=>true,assertHandshakeBinding,port=3000,timeoutMs=20000,incidentPreflight=false}={}){
 if(typeof project!=='string'||!isAbsolute(project)||!versionOk(version)||!hex(digest)||!hex(serverDigest)||!expected?.database||!/^\d{1,10}$/.test(expected.databaseOid)||!/^\d{1,20}$/.test(expected.systemIdentifier)||!scope?.signal||typeof scope.assertActive!=='function'||(![observeSession,verifyRelease,onSpawn].every(f=>typeof f==='function')||assertHandshakeBinding!==undefined&&typeof assertHandshakeBinding!=='function')||!environment||typeof environment!=='object'||Array.isArray(environment)||environment.ARS_LISTEN_HOST!=='127.0.0.1'||environment.PORT!==String(port)||!Number.isInteger(port)||port<1||port>65535||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>60000)throw Error('Bound protected process configuration required.');
 if(typeof incidentPreflight!=='boolean'||incidentPreflight!==(environment.ARS_INCIDENT_PROTECTED_STARTUP==='1'))throw Error('Protected process mode mismatch.');
 const root=resolve(project),entry=join(root,'dist','server.cjs');
 if(!samePath(await realpath(root),root)||!(await lstat(root)).isDirectory())throw Error('Invalid protected release directory.');
 const checkRelease=async()=>{
  await scope.assertActive();
  if(scope.signal.aborted||await verifyRelease({project:root,version,digest,serverDigest})!==true||await executableDigest(entry)!==serverDigest)throw Error('Protected release identity mismatch.');
  await scope.assertActive();
 };
 // The full signed-tree review may take longer than the legacy child's
 // 15-second challenge deadline on Windows. Complete it before fork and
 // after writer confirmation (readiness); inside timed transport checks, check
 // the exact executable, durable startup binding and live maintenance gate.
 // This does not grant business traffic or replace the full commit review.
 const checkHandshake=async()=>{
  if(assertHandshakeBinding===undefined)return checkRelease();
  await scope.assertActive();
  if(scope.signal.aborted||await assertHandshakeBinding()!==true||await executableDigest(entry)!==serverDigest)throw Error('Protected handshake identity mismatch.');
  await scope.assertActive();
 };
 await checkRelease();
 // Never inherit arbitrary NODE_OPTIONS, preload flags or a parent's IPC
 // channel configuration. The trusted caller constructs the environment.
 if(Object.keys(environment).some(k=>/^(NODE_OPTIONS|NODE_CHANNEL_FD|NODE_UNIQUE_ID|NODE_PATH)$/i.test(k)))throw Error('Unsafe protected process environment.');
 const child=fork(entry,[],{cwd:root,env:{...environment},execArgv:[],stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
 const channel=inbox(child,scope.signal);
 const token=randomBytes(32).toString('hex');
 let session,phase='starting',closed=false;
 const binding=Object.freeze({pid:child.pid,digest});
 const alive=()=>{if(!channel.alive())throw channel.failure()||new ProtectedChildTransportError('Protected process no longer alive.');};
 const matching=(m,type)=>m?.schema===1&&m.type===type&&m.pid===child.pid&&m.version===version&&m.digest===serverDigest;
 const verifySession=async()=>{
  const actual=await observeSession(session.pid);
  if(!equalSession(session,actual)||actual.systemIdentifier!==expected.systemIdentifier)throw Error('Protected process database session mismatch.');
 };
 const stop=async()=>{
  if(closed)return !!channel.exit();
  // This child is a readiness-only process and has never admitted billing.
  // Disconnect its authenticated private channel; the backend terminates on
  // disconnect. Do not kill arbitrary PIDs or stop PostgreSQL.
  if(child.connected)child.disconnect();
  let timer;
  try{
   await Promise.race([channel.exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Protected child exit unconfirmed.')),timeoutMs);})]);
   closed=true;channel.close();return true;
  }finally{clearTimeout(timer);}
 };
 try{
  if(await onSpawn(binding)!==true)throw Error('Durable protected spawn evidence unavailable.');
  const ready=await channel.receive(timeoutMs);
  if(!matching(ready,'ready-for-challenge'))throw Error('Protected process release challenge mismatch.');
  await checkHandshake();alive();
  await channel.send({schema:1,type:'challenge',token,pid:child.pid,version,digest:serverDigest});
  const proof=await channel.receive(timeoutMs);
  if(!matching(proof,'proof')||proof.token!==token)throw Error('Protected process authentication failed.');
  session=Object.freeze({...proof.session});
  if(!Number.isSafeInteger(session.pid)||session.pid<1||session.pid===scope.owner.pid||typeof session.started!=='string'||!session.started||session.started.length>128||session.database!==expected.database||session.databaseOid!==expected.databaseOid)throw Error('Invalid protected child session.');
  await verifySession();await checkHandshake();alive();phase='authenticated';
  return Object.freeze({
   binding,
   async authenticate(request){
    if(phase!=='authenticated'||request?.pid!==binding.pid||request.digest!==binding.digest)throw Error('Protected child authentication binding mismatch.');
    alive();await verifySession();alive();
    return Object.freeze({authenticated:true,pid:binding.pid,digest,backendPid:session.pid,started:session.started,database:session.database,databaseOid:session.databaseOid,systemIdentifier:expected.systemIdentifier});
   },
   async accept(auth){
    if(phase!=='authenticated'||auth?.pid!==session.pid||auth.started!==session.started||auth.processPid!==binding.pid||auth.digest!==digest)throw Error('Protected child transfer binding mismatch.');
    phase='transferring';alive();
    await channel.send({schema:1,type:'accepted',token,owner:{pid:scope.owner.pid,started:scope.owner.started}});
    const acquired=await channel.receive(timeoutMs);
    if(acquired?.schema!==1||acquired.type!=='writer-acquired'||acquired.token!==token||!equalSession(acquired.session,session))throw Error('Protected writer acknowledgement mismatch.');
    await verifySession();alive();phase='writer-acquired';return true;
   },
   async acknowledge(auth){
    if(phase!=='writer-acquired'||auth?.pid!==session.pid||auth.started!==session.started||auth.processPid!==binding.pid||auth.digest!==digest)throw Error('Protected initialization binding mismatch.');
    await verifySession();alive();await channel.send({schema:1,type:'writer-confirmed',token});phase='initializing';return true;
   },
   async incidentReady(){
    if(!incidentPreflight||phase!=='initializing')throw Error('Private incident preflight not requested.');
    const m=await channel.receive(timeoutMs);
    if(!matching(m,'incident-preflight-ready')||m.token!==token)throw Error('Private incident preflight identity mismatch.');
    await verifySession();await checkRelease();alive();phase='incident-ready';
    return Object.freeze({pid:binding.pid,digest,privatePreflightVerified:true,businessTrafficAllowed:false});
   },
   async ready(){
    if(incidentPreflight)throw Error('Incident preflight cannot certify operational readiness.');
    if(phase!=='initializing'&&phase!=='ready')throw Error('Protected process initialization not confirmed.');
    // A full Windows signed-tree scan can take minutes and is not an HTTP
    // startup timeout. Keep the scan outside the bounded readiness polling,
    // then re-observe the exact process, session and locked readiness before
    // returning. Generic callers retain their existing full poll guard.
    if(assertHandshakeBinding!==undefined){
     await waitForInstalledRelease(version,binding.pid,{port,timeoutMs:300000,signal:scope.signal,protectedOnly:true,assertActive:async()=>{alive();await checkHandshake();}});
     alive();await checkRelease();await verifySession();await checkHandshake();alive();
     await verifyInstalledRelease(version,binding.pid,port,{signal:scope.signal,protectedOnly:true});
     await checkHandshake();
    }else{
     await waitForInstalledRelease(version,binding.pid,{port,timeoutMs:Math.min(300000,timeoutMs*5),signal:scope.signal,protectedOnly:true,assertActive:async()=>{alive();await checkRelease();}});
    }
    alive();phase='ready';return Object.freeze({pid:binding.pid,digest});
   },
   // Commit verifier is already inside the non-reentrant protection scope.
   async verifyCommitReadiness(auth,receipt){
    if(phase!=='ready'||auth?.pid!==session.pid||auth.started!==session.started||auth.processPid!==binding.pid||receipt?.pid!==binding.pid||receipt.digest!==digest)return false;
    alive();await verifySession();if(await executableDigest(entry)!==serverDigest)return false;
    await verifyInstalledRelease(version,binding.pid,port,{signal:scope.signal,protectedOnly:true});
    alive();return true;
   },
   async stop(receipt){
    if(receipt?.pid!==binding.pid||receipt.digest!==digest)throw Error('Protected process stop identity mismatch.');
    return stop();
   },
   async stopped(auth){
    return auth?.processPid===binding.pid&&auth.pid===session.pid&&auth.started===session.started&&auth.digest===digest&&!!channel.exit();
   }
  });
 }catch(error){
  // Retain the caller's maintenance hold if exit cannot be verified.
  try{await stop();}catch(stopError){throw new ProtectedChildExitUnconfirmedError(stopError);}
  throw error;
 }
}

// Production-specific wrapper: no browser-provided paths or generic startup
// flag can authorize a child. The verified attempt must already be durable.
export async function launchInstalledProtectedProcess(options){
 const {installedStartupLocations,captureInstalledStartupEvidence}=await import('./installed-startup-evidence.mjs');
 const loc=installedStartupLocations();
 const evidence=captureInstalledStartupEvidence(loc,{id:options.id,attempt:options.attempt,revision:options.revision,project:options.project,runtime:loc.runtime,version:options.version,serverDigest:options.serverDigest});
 if(evidence.record.releaseDigest!==options.digest||evidence.record.owner.pid!==options.scope.owner.pid||evidence.record.owner.started!==options.scope.owner.started||options.port!==3000)throw Error('Installed process authorization mismatch.');
 for(const key of ['database','databaseOid','systemIdentifier'])if(evidence.record.database[key]!==options.expected[key])throw Error('Installed process database binding mismatch.');
 const verify=options.verifyRelease;
 await evidence.verifySelectedJournal(options.scope.assertActive);
 return launchProtectedProcess({...options,onSpawn:binding=>retainProtectedSpawn({folder:join(loc.state,'installed-update-recovery',options.id),intent:evidence.record,role:options.attempt,revision:options.revision,pid:binding.pid,scope:options.scope}),environment:{...options.environment,NODE_ENV:'production',ARS_LISTEN_HOST:'127.0.0.1',PORT:'3000',ARS_RUNTIME_ROOT:loc.runtime,ARS_INSTALLED_PROTECTED_STARTUP:'1',ARS_INSTALLED_UPDATE_ID:options.id,ARS_INSTALLED_UPDATE_ATTEMPT:options.attempt,ARS_INSTALLED_UPDATE_REVISION:options.revision},assertHandshakeBinding:()=>evidence.assertCurrent(),verifyRelease:async binding=>evidence.assertCurrent()===true&&await verify(binding)===true});
}
