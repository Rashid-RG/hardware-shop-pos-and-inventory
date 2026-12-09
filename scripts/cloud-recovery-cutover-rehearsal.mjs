// Disposable cutover orchestration. No production startup or authorization.
// The caller provides verified native/database protection and idempotent stages.
// On uncertain protection or journal state, retain evidence and stop.
import {createHash} from 'node:crypto';
import {open,lstat,realpath,readdir,readFile} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {assertInstalledCloudClusterScope} from './cloud-recovery-cluster-fence.mjs';
import {switchInstalledCloudDatabase,recoveryDatabaseNames,classifyDatabaseCutover} from './cloud-recovery-database-switch.mjs';
import {readWindowsCloudRecoveryEvidence} from './windows-cloud-recovery-hold.mjs';
import {switchInstalledWindowsCloudRegistration} from './windows-cloud-registration-switch-rehearsal.mjs';
import {observeCloudRecoveryUploads,switchCloudRecoveryUploads} from './cloud-recovery-upload-switch.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const transitions={
 prepared:['candidate-started','rollback-started'],
 'candidate-started':['candidate-database','rollback-started'],
 'candidate-database':['candidate-uploads','rollback-started'],
 'candidate-uploads':['candidate-binding','rollback-started'],
 'candidate-binding':['candidate-verified','rollback-started'],
 'rollback-started':['rollback-database'],
 'rollback-database':['rollback-uploads'],
 'rollback-uploads':['rollback-binding'],
 'rollback-binding':['previous-verified'],
 'candidate-verified':['rollback-started'],
 'previous-verified':[]
};
const name=n=>'cloud-cutover-'+String(n).padStart(4,'0')+'.json';
async function readRecord(path){
 const st=await lstat(path);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size<1||st.size>8192||!same(await realpath(path),path))throw Error('Invalid cutover journal member.');
 const raw=await readFile(path);
 const after=await lstat(path);
 if(raw.length!==st.size||['dev','ino','size','mtimeMs','ctimeMs'].some(k=>st[k]!==after[k]))throw Error('Cutover journal changed.');
 return {raw,record:JSON.parse(raw.toString('utf8'))};
}
export async function inspectCloudCutoverJournal(directory,bindingDigest){
 const observed=await inspect(directory,bindingDigest);
 return Object.freeze({...observed,operationalRecoveryAuthorized:false,startupAllowed:false});
}
async function inspect(directory,bindingDigest){
 if(!hex(bindingDigest)||!isAbsolute(directory)||!same(resolve(directory),directory)||!same(await realpath(directory),directory)||(await lstat(directory)).isDirectory()!==true)throw Error('Bound recovery journal directory required.');
 const entries=(await readdir(directory)).filter(n=>/^cloud-cutover-/i.test(n)).sort();
 if(entries.length>16)throw Error('Unexpected cutover journal length.');
 let phase=null,previous=null,sequence=0;
 for(const entry of entries){
  const next=sequence+1;
  if(entry!==name(next))throw Error('Unexpected cutover journal sequence.');
  const {raw,record:r}=await readRecord(join(directory,entry));
  if(r.schema!==1||r.kind!=='cloud-cutover-rehearsal'||r.sequence!==next||r.previousDigest!==previous||r.bindingDigest!==bindingDigest||r.startupAllowed!==false||r.operationalRecoveryAuthorized!==false||!Number.isFinite(Date.parse(r.createdAt))||(phase===null?r.phase!=='prepared':!transitions[phase].includes(r.phase)))throw Error('Invalid cutover journal chain.');
  sequence=next;phase=r.phase;previous=hash(raw);
 }
 return {phase,sequence,previous};
}
async function append(directory,bindingDigest,expected,phase){
 const actual=await inspect(directory,bindingDigest);
 if(actual.phase!==expected.phase||actual.sequence!==expected.sequence||actual.previous!==expected.previous||(actual.phase===null?phase!=='prepared':!transitions[actual.phase].includes(phase)))throw Error('Stale cutover journal transition.');
 const record={schema:1,kind:'cloud-cutover-rehearsal',sequence:actual.sequence+1,previousDigest:actual.previous,bindingDigest,phase,createdAt:new Date().toISOString(),startupAllowed:false,operationalRecoveryAuthorized:false};
 const file=await open(join(directory,name(record.sequence)),'wx',0o600);
 try{await file.writeFile(JSON.stringify(record)+'\n');await file.sync();}finally{await file.close();}
 if(process.platform!=='win32'){const dir=await open(directory,'r');try{await dir.sync();}finally{await dir.close();}}
 const verified=await inspect(directory,bindingDigest);
 if(verified.phase!==phase||verified.sequence!==record.sequence)throw Error('Cutover journal publication uncertain.');
 return verified;
}
export async function executeCloudCutoverRehearsal({directory,bindingDigest,signal,assertProtected,switchDatabase,switchUploads,switchBinding,verifySelection,rollbackVerifiedCandidate=false}={}){
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.ARS_CLOUD_CUTOVER_CI!=='disposable-postgres'||typeof rollbackVerifiedCandidate!=='boolean'||!signal||![assertProtected,switchDatabase,switchUploads,switchBinding,verifySelection].every(f=>typeof f==='function'))throw Error('Disposable protected cutover rehearsal required.');
 return executeBoundCloudCutover({directory,bindingDigest,signal,assertProtected,switchDatabase,switchUploads,switchBinding,verifySelection,rollbackVerifiedCandidate});
}
// Protected selection only: the selected database stays disconnected.
// A journal completion is NOT operational readiness or permission to reopen.
export async function executeInstalledCloudCutover(client,{state,scope,rollbackVerifiedCandidate=false}={}){
 if(typeof rollbackVerifiedCandidate!=='boolean'||process.platform!=='win32'||!process.env.LOCALAPPDATA||!isAbsolute(state||'')||!same(state,join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor')))throw Error('Protected installed Windows cutover required.');
 await assertInstalledCloudClusterScope(client,scope);
 const evidence=readWindowsCloudRecoveryEvidence(state,scope.recoveryId);
 if(evidence.holdDigest!==scope.holdDigest)throw Error('Installed recovery journal binding differs.');
 const assertProtected=()=>assertInstalledCloudClusterScope(client,scope);
 const uploadOptions={state,runtime:join(state,'runtime'),destination:evidence.folder,receipt:evidence.rollback,signal:scope.signal,assertProtected};
 const names=recoveryDatabaseNames(scope.recoveryId,'installed-windows');
 const verifySelection=async direction=>{
  await assertProtected();
  const actual=readWindowsCloudRecoveryEvidence(state,scope.recoveryId);
  if(actual.holdDigest!==evidence.holdDigest||actual.registrationSelection!==direction)return false;
  const rows=(await client.query('SELECT datname AS name,oid::text AS oid,datallowconn AS "allowConnections" FROM pg_database WHERE datname=ANY($1::text[])',[Object.values(names)])).rows;
  if(rows.some(r=>r.allowConnections!==false)||classifyDatabaseCutover(rows,{recoveryId:scope.recoveryId,previousOid:scope.previousOid,candidateOid:scope.candidateOid,profile:'installed-windows'})!==direction)return false;
  const uploads=await observeCloudRecoveryUploads(uploadOptions);
  await assertProtected();
  return uploads.selection===direction||uploads.selection==='unchanged';
 };
 const result=await executeBoundCloudCutover({directory:evidence.folder,bindingDigest:evidence.holdDigest,signal:scope.signal,assertProtected,switchDatabase:direction=>switchInstalledCloudDatabase(client,{scope,direction}),switchUploads:direction=>switchCloudRecoveryUploads({...uploadOptions,direction}),switchBinding:direction=>switchInstalledWindowsCloudRegistration(client,{state,scope,direction}),verifySelection,rollbackVerifiedCandidate});
 return Object.freeze({...result,selectionVerified:true,connectionsDisabled:true,operationalReady:false});
}
async function executeBoundCloudCutover({directory,bindingDigest,signal,assertProtected,switchDatabase,switchUploads,switchBinding,verifySelection,rollbackVerifiedCandidate=false}){
 const check=async()=>{signal.throwIfAborted();if(await assertProtected()!==true)throw Error('Cutover protection lost.');signal.throwIfAborted();};
 await check();
 let current=await inspect(directory,bindingDigest);
 const persist=async phase=>{await check();current=await append(directory,bindingDigest,current,phase);await check();};
 const verify=async direction=>{await check();if(await verifySelection(direction)!==true)throw Error('Combined recovery readiness not verified.');await check();};
 const select=async(fn,direction,allowUnchanged=false)=>{
  await check();
  const result=await fn(direction);
  if(result?.startupAllowed!==false||result.operationalRecoveryAuthorized!==false||(result.selection!==direction&&!(allowUnchanged&&result.selection==='unchanged')))throw Error('Recovery stage selection not verified.');
  await check();
 };
 const result=()=>Object.freeze({phase:current.phase,selection:current.phase==='candidate-verified'?'candidate':'previous',operationalRecoveryAuthorized:false,startupAllowed:false});
 if(current.phase==='previous-verified'){await verify('previous');return result();}
 if(current.phase==='candidate-verified'){
  await verify('candidate');
  if(!rollbackVerifiedCandidate)return result();
  // A later protected startup failure may require rollback after selection
  // has already been journaled. Caller must first prove the child stopped
  // and the cluster scope requires both databases closed and session-free.
  await persist('rollback-started');
 }else if(rollbackVerifiedCandidate&&current.phase===null){
  throw Error('No verified candidate exists for post-selection rollback.');
 }
 // An existing journal indicates an interrupted attempt. Roll back rather
 // than assume the candidate was fully selected or retry forward automatically.
 const fresh=current.phase===null;
 if(fresh){await persist('prepared');await verify('previous');await persist('candidate-started');
  try{
   await select(switchDatabase,'candidate');await persist('candidate-database');
   await select(switchUploads,'candidate',true);await persist('candidate-uploads');
   await select(switchBinding,'candidate');await persist('candidate-binding');
   await verify('candidate');
   // Include the terminal journal publication in the failure boundary.
   // A verified candidate with a lost acknowledgement is not permission
   // to start it. Roll back only after re-observing a valid durable chain
   // under the original protection.
   await persist('candidate-verified');
   return result();
  }catch{
   await check();
   current=await inspect(directory,bindingDigest);
   if(!['candidate-started','candidate-database','candidate-uploads','candidate-binding','candidate-verified'].includes(current.phase))throw Error('Unexpected candidate interruption journal; retain recovery hold.');
  }
 }
 if(!current.phase.startsWith('rollback-'))await persist('rollback-started');
 if(current.phase==='rollback-started'){await select(switchDatabase,'previous');await persist('rollback-database');}
 if(current.phase==='rollback-database'){await select(switchUploads,'previous',true);await persist('rollback-uploads');}
 if(current.phase==='rollback-uploads'){await select(switchBinding,'previous');await persist('rollback-binding');}
 await verify('previous');await persist('previous-verified');return result();
}
