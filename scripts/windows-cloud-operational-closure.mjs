// Internal closure of a completed cloud recovery. No CLI or UI entry point.
// The previous database remains closed. Global launch hold is removed last.
// Managed releases retain their exact original pointer and authorization.
import {join,isAbsolute,resolve} from 'node:path';
import {open,lstat,unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {readArchivedWindowsCloudRecoveryEvidence} from './windows-cloud-recovery-hold.mjs';
import {inspectCloudOperationalPreparation,verifyCloudRestartRollback} from './windows-cloud-restart-preparation.mjs';
import {observePriorCloudOperationalRelease} from './installed-operational-restart.mjs';
import {classifyDatabaseCutover,recoveryDatabaseNames} from './cloud-recovery-database-switch.mjs';
import {assertPriorCloudProcessesExited} from './windows-cloud-process-lifecycle.mjs';
import {observeCloudRecoveryUploads} from './cloud-recovery-upload-switch.mjs';
const markers=['maintenance-shutdown.json','maintenance.json','cloud-recovery-pending.json'];
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
async function exists(path){try{await lstat(path);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function retain(path,raw){
 let f;
 try{f=await open(path,'wx',0o600);}catch(e){if(e.code!=='EEXIST')throw e;}
 if(f){try{await f.writeFile(raw);await f.sync();}finally{await f.close();}}
 if(!readBoundFile(path,65536).equals(raw))throw Error('Cloud restart receipt differs.');
}
// This ordered, restartable filesystem transition is shared with a fixture
// in CI. Its caller must independently establish the real cluster and native
// mutex. It never creates or overwrites business files.
export async function closeCloudRestartMarkers({control,folder,markerDigests,receipt,assertProtected,assertOpened}={}){
 if(!isAbsolute(control||'')||!isAbsolute(folder||'')||!Buffer.isBuffer(receipt)||!markers.every(n=>hex(markerDigests?.[n]))||typeof assertProtected!=='function'||typeof assertOpened!=='function')throw Error('Bound cloud closure required.');
 const receiptPath=join(control,'cloud-operational-restart.json'),savedPath=join(folder,'cloud-operational-restart.json');
 const check=async()=>{
  if(await assertProtected()!==true)throw Error('Cloud closure protection lost.');
  const present=[];
  for(const n of markers){
   const archived=readBoundFile(join(folder,'restart-archived-'+n),65536);
   if(hash(archived)!==markerDigests[n])throw Error('Cloud closure archive differs.');
   const p=join(control,n),live=await exists(p);
   if(live&&!readBoundFile(p,65536).equals(archived))throw Error('Cloud closure live marker differs.');
   present.push(live);
  }
  if(present.some((v,i)=>v&&present.slice(i+1).some(x=>!x)))throw Error('Cloud closure marker order differs.');
  return present;
 };
 const initial=await check();
 if(initial.some(v=>!v)&&(!await exists(receiptPath)||!await exists(savedPath)))throw Error('Interrupted closure lacks authorization.');
 await retain(savedPath,receipt);await check();
 await retain(receiptPath,receipt);await check();
 const verify=async()=>{await check();if(!readBoundFile(receiptPath,65536).equals(receipt)||!readBoundFile(savedPath,65536).equals(receipt)||await assertOpened()!==true)throw Error('Cloud operational opening not verified.');};
 await verify();
 for(const n of markers){await verify();const live=join(control,n);if(await exists(live))await unlink(live);}
 await verify();
 if((await check()).some(Boolean))throw Error('Cloud closure incomplete.');
 return Object.freeze({status:'restart-authorized',operationalReady:false});
}
export async function finalizeWindowsCloudOperationalRestart(client,{loc,project,recoveryId,authorizationDigest,confirmation,signal,assertNativeStopped,assertNativeDatabase,verifyRelease}={}){
 if(process.platform!=='win32'||loc?.platform!=='win32'||!process.env.LOCALAPPDATA||!same(loc.state,join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'))||!same(loc.control,join(loc.state,'desktop-control'))||!same(loc.runtime,join(loc.state,'runtime'))||client?.connectionParameters?.database!=='postgres'||client.connectionParameters.host!=='127.0.0.1'||String(client.connectionParameters.port)!=='5433'||client.connectionParameters.user!=='ars'||!hex(authorizationDigest)||confirmation!=='REOPEN VERIFIED CLOUD RECOVERY'||!signal||![assertNativeStopped,assertNativeDatabase,verifyRelease].every(f=>typeof f==='function'))throw Error('Explicit native cloud operational restart required.');
 const initial=readArchivedWindowsCloudRecoveryEvidence(loc.state,recoveryId);
 const h=initial.handoff,names=recoveryDatabaseNames(recoveryId,'installed-windows');
 const all=Object.values(names);
 let owner,locked=false;
 const native=async()=>{signal.throwIfAborted();if(await assertNativeStopped()!==true||await assertNativeDatabase()!==true)throw Error('Native cloud closure protection unavailable.');signal.throwIfAborted();};
 const cluster=async()=>{
  const r=(await client.query("SELECT pg_backend_pid() AS pid,backend_start::text AS started,current_database() AS database,system_identifier::text AS identity FROM pg_stat_activity,pg_control_system() WHERE pid=pg_backend_pid()")).rows;
  if(r.length!==1||r[0].database!=='postgres'||r[0].identity!==h.systemIdentifier)throw Error('Cloud closure cluster identity differs.');
  return r[0];
 };
 const check=async()=>{
  await native();
  if(!locked||!isDeepStrictEqual(owner,await cluster()))throw Error('Cloud closure cluster owner differs.');
  const lock=(await client.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=194972731 AND objid=2 AND objsubid=2 AND mode='ExclusiveLock' AND granted) AS held")).rows;
  if(lock.length!==1||lock[0].held!==true)throw Error('Cloud closure cluster lock lost.');
  const e=readArchivedWindowsCloudRecoveryEvidence(loc.state,recoveryId);
  if(e.holdDigest!==initial.holdDigest||!isDeepStrictEqual(e.handoff,h)||!isDeepStrictEqual(e.pair,initial.pair)||e.registrationSelection!==initial.registrationSelection)throw Error('Cloud closure selection changed.');
  const busy=(await client.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=ANY($1::text[])) OR EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=ANY($1::text[])) AS busy",[all])).rows;
  if(busy.length!==1||busy[0].busy!==false)throw Error('Existing sessions block cloud closure.');
  signal.throwIfAborted();return true;
 };
 const inventory=async()=>{
  const rows=(await client.query('SELECT datname AS name,oid::text AS oid,datallowconn AS "allowConnections" FROM pg_database WHERE datname=ANY($1::text[])',[all])).rows;
  if(classifyDatabaseCutover(rows,{recoveryId,previousOid:h.originalDatabaseOid,candidateOid:h.candidateDatabaseOid,profile:'installed-windows'})!==initial.registrationSelection||rows.some(r=>r.name!==names.active&&r.allowConnections!==false))throw Error('Cloud closure database selection differs.');
  return rows.find(r=>r.name===names.active).allowConnections;
 };
 try{
  await native();owner=await cluster();
  const q=await client.query('SELECT pg_try_advisory_lock(194972731,2) AS acquired');
  if(q.rows?.length!==1||q.rows[0].acquired!==true)throw Error('Another cluster recovery coordinator is active.');
  locked=true;await check();
  const options={project,recoveryId,signal,assertProtected:check};
  const prep=await inspectCloudOperationalPreparation(loc,options),folder=initial.folder;
  const aRaw=readBoundFile(join(folder,'cloud-restart-authorization-'+prep.terminalDigest+'.json'),65536),a=parse(aRaw);
  const prior=await observePriorCloudOperationalRelease(loc,{database:initial.admission.database,project,version:prep.version,serverDigest:prep.serverDigest,assertProtected:check});
  const expected={schema:1,kind:'windows-cloud-restart-authorization-preparation',recoveryId,project,runtime:loc.runtime,version:prep.version,releaseDigest:prep.releaseDigest,serverDigest:prep.serverDigest,originalDatabase:initial.admission.database,database:prep.database,selection:prep.selection,holdDigest:prep.holdDigest,terminalDigest:prep.terminalDigest,preparationDigest:prep.preparationDigest,priorOperationalRelease:prior,markers:prep.markers,activationAllowed:false,startupAllowed:false,operationalRecoveryAuthorized:false,operationalReady:false};
  if(hash(aRaw)!==authorizationDigest||!isDeepStrictEqual(a,expected))throw Error('Cloud closure authorization differs.');
  if(prior.mode==='managed-release'){
   if(!initial.handoff.release||!isDeepStrictEqual(initial.handoff.release.prior,prior))throw Error('Managed release recovery was not bound before staging.');
   for(const [name,digest] of [['installed-operational-release.json',prior.receiptDigest],['installed-selected-release.json',prior.pointerDigest]])if(hash(readBoundFile(join(folder,'restart-archived-'+name),65536))!==digest)throw Error('Cloud prior release archive differs.');
  }else if(prior.mode!=='initial-installation')throw Error('Unsupported cloud release provenance.');
  if(!prep.markerPresence['cloud-recovery-pending.json'])throw Error('Cloud recovery has no live closure hold.');
  if(await verifyRelease({project,version:prep.version,digest:prep.releaseDigest,serverDigest:prep.serverDigest})!==true)throw Error('Cloud closure release review failed.');
  await assertPriorCloudProcessesExited({folder,recoveryId,assertProtected:check});
  await verifyCloudRestartRollback(folder,initial.admission,signal,check);
  const uploads=await observeCloudRecoveryUploads({state:loc.state,runtime:loc.runtime,destination:folder,receipt:initial.rollback,signal,assertProtected:check});
  if(![prep.selection,'unchanged'].includes(uploads.selection))throw Error('Cloud closure uploads differ.');
  const receipt=Buffer.from(JSON.stringify({schema:1,kind:'windows-cloud-operational-restart',recoveryId,project,runtime:loc.runtime,version:prep.version,serverDigest:prep.serverDigest,database:prep.database,selection:prep.selection,authorizationDigest,terminalDigest:prep.terminalDigest,operationalReady:false})+'\n');
  // Retain the receipt before reopening, so an interrupted open can be
  // distinguished from an unauthorized connection setting change.
  const saved=join(folder,'cloud-operational-restart.json'),published=join(loc.control,'cloud-operational-restart.json');
  if(await inventory()&&(!await exists(saved)||!await exists(published)||!readBoundFile(saved,65536).equals(receipt)||!readBoundFile(published,65536).equals(receipt)))throw Error('Unexpected open database before cloud closure.');
  await retain(saved,receipt);await check();await retain(published,receipt);await check();
  if(!await inventory())await client.query('ALTER DATABASE "'+names.active+'" ALLOW_CONNECTIONS true');
  const assertOpened=async()=>await check()===true&&await inventory()===true;
  const result=await closeCloudRestartMarkers({control:loc.control,folder,markerDigests:prep.markers,receipt,assertProtected:check,assertOpened});
  return Object.freeze({...result,database:prep.database,selection:prep.selection});
 }finally{
  if(locked){const q=await client.query('SELECT pg_advisory_unlock(194972731,2) AS released');if(q.rows?.length!==1||q.rows[0].released!==true)throw Error('Cloud closure lock release unconfirmed.');}
 }
}

// Ordinary startup must independently validate the new database binding.
// Neither an archived hold nor an operational receipt alone grants startup.
// The earlier signed update authorization, when present, remains intact.
export async function inspectCloudOperationalRestart(loc,{assertProtected,priorRelease=null}={}){
 if(loc?.platform!=='win32'||!same(loc.control,join(loc.state,'desktop-control'))||!same(loc.runtime,join(loc.state,'runtime'))||typeof assertProtected!=='function')throw Error('Bound cloud operational startup review required.');
 const published=join(loc.control,'cloud-operational-restart.json');
 if(!await exists(published))return null;
 const check=async()=>{if(await assertProtected()!==true)throw Error('Cloud operational startup protection lost.');return true;};
 await check();
 const raw=readBoundFile(published,65536),r=parse(raw);
 if(r?.schema!==1||r.kind!=='windows-cloud-operational-restart'||!hex(r.authorizationDigest)||!hex(r.terminalDigest)||r.operationalReady!==false||!isAbsolute(r.project||'')||!same(r.runtime,loc.runtime))throw Error('Invalid cloud operational restart receipt.');
 const e=readArchivedWindowsCloudRecoveryEvidence(loc.state,r.recoveryId);
 if(Object.values(e.markerPresence).some(Boolean)||!readBoundFile(join(e.folder,'cloud-operational-restart.json'),65536).equals(raw))throw Error('Cloud operational closure incomplete.');
 const signal=new AbortController().signal;
 const prep=await inspectCloudOperationalPreparation(loc,{project:r.project,recoveryId:r.recoveryId,signal,assertProtected:check});
 const aRaw=readBoundFile(join(e.folder,'cloud-restart-authorization-'+prep.terminalDigest+'.json'),65536),a=parse(aRaw);
 const prior=await observePriorCloudOperationalRelease(loc,{database:e.admission.database,project:r.project,version:prep.version,serverDigest:prep.serverDigest,assertProtected:check});
 const expected={schema:1,kind:'windows-cloud-restart-authorization-preparation',recoveryId:r.recoveryId,project:r.project,runtime:loc.runtime,version:prep.version,releaseDigest:prep.releaseDigest,serverDigest:prep.serverDigest,originalDatabase:e.admission.database,database:prep.database,selection:prep.selection,holdDigest:prep.holdDigest,terminalDigest:prep.terminalDigest,preparationDigest:prep.preparationDigest,priorOperationalRelease:prior,markers:prep.markers,activationAllowed:false,startupAllowed:false,operationalRecoveryAuthorized:false,operationalReady:false};
 if(hash(aRaw)!==r.authorizationDigest||!isDeepStrictEqual(a,expected)||!isDeepStrictEqual(r,{schema:1,kind:'windows-cloud-operational-restart',recoveryId:r.recoveryId,project:r.project,runtime:loc.runtime,version:prep.version,serverDigest:prep.serverDigest,database:prep.database,selection:prep.selection,authorizationDigest:r.authorizationDigest,terminalDigest:prep.terminalDigest,operationalReady:false}))throw Error('Cloud operational authorization differs.');
 if(prior.mode==='managed-release'){
  if(!priorRelease||!isDeepStrictEqual(priorRelease.database,e.admission.database)||!same(priorRelease.release?.project,r.project)||priorRelease.release?.version!==r.version||priorRelease.release?.serverDigest!==r.serverDigest)throw Error('Prior managed release does not match cloud recovery.');
  for(const [name,digest] of [['installed-operational-release.json',prior.receiptDigest],['installed-selected-release.json',prior.pointerDigest]])if(hash(readBoundFile(join(e.folder,'restart-archived-'+name),65536))!==digest)throw Error('Cloud prior release archive differs.');
 }else if(priorRelease!==null)throw Error('Unexpected prior managed release.');
 await check();
 if(!readBoundFile(published,65536).equals(raw)||!readBoundFile(join(e.folder,'cloud-operational-restart.json'),65536).equals(raw)||!isDeepStrictEqual(await inspectCloudOperationalPreparation(loc,{project:r.project,recoveryId:r.recoveryId,signal,assertProtected:check}),prep))throw Error('Cloud operational restart changed.');
 return Object.freeze({...priorRelease,release:Object.freeze(priorRelease?{...priorRelease.release}:{project:r.project,version:r.version,digest:prep.releaseDigest,serverDigest:r.serverDigest}),database:Object.freeze({...prep.database}),runtime:loc.runtime,cloudRecoveryId:r.recoveryId});
}
