// Final protected preparation only. Retains exact marker bytes and verifies
// rollback media before any operational closure may be attempted.
import {createHash} from 'node:crypto';
import {join,isAbsolute,resolve} from 'node:path';
import {open,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {readWindowsCloudRecoveryEvidence,readArchivedWindowsCloudRecoveryEvidence} from './windows-cloud-recovery-hold.mjs';
import {inspectCompletedCloudReadiness,inspectArchivedCloudReadiness} from './windows-cloud-startup-evidence.mjs';
import {assertPriorCloudProcessesExited} from './windows-cloud-process-lifecycle.mjs';
import {assertInstalledCloudClusterScope} from './cloud-recovery-cluster-fence.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {inspectCloudCutoverJournal} from './cloud-recovery-cutover-rehearsal.mjs';
import {observePriorCloudOperationalRelease} from './installed-operational-restart.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const markers=['maintenance-shutdown.json','maintenance.json','cloud-recovery-pending.json'];
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
async function archiveHash(path,signal){
 const before=await lstat(path);
 if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||!same(await realpath(path),path))throw Error('Invalid retained rollback member.');
 const fd=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(before,await fd.stat()))throw Error('Rollback member replaced.');
  const h=createHash('sha256');
  for await(const chunk of fd.createReadStream({autoClose:false})){signal.throwIfAborted();h.update(chunk);}
  if(!stable(before,await fd.stat())||!stable(before,await lstat(path))||!same(await realpath(path),path))throw Error('Rollback member changed.');
  return h.digest('hex');
 }finally{await fd.close();}
}
export async function verifyCloudRestartRollback(folder,admission,signal,assertProtected){
 if(!isAbsolute(folder||'')||!same(resolve(folder),folder)||!same(await realpath(folder),folder)||!signal||typeof assertProtected!=='function')throw Error('Bound rollback archive required.');
 const check=async()=>{signal.throwIfAborted();if(await assertProtected()!==true)throw Error('Rollback verification protection lost.');};
 const digests=admission?.archiveDigests;
 const keys=Object.keys(digests||{}),dump=keys.find(n=>/^ars-hardware_pos_ars-[a-z0-9_-]+-with-uploads\.dump$/.test(n));
 if(!dump||keys.length!==4||!keys.every(n=>hex(digests[n])))throw Error('Invalid retained rollback inventory.');
 const zip=dump.slice(0,-5)+'-uploads.zip',names=[dump,dump+'.sha256',zip,zip+'.sha256'];
 if(!names.every(n=>Object.hasOwn(digests,n)))throw Error('Invalid retained rollback inventory.');
 await check();await verifyBackup(join(folder,dump),{signal});
 for(const name of names){await check();if(await archiveHash(join(folder,name),signal)!==digests[name])throw Error('Retained rollback archive differs.');}
 await check();return true;
}
async function retain(path,raw){
 let fd;
 try{fd=await open(path,'wx',0o600);}catch(error){if(error.code!=='EEXIST')throw error;}
 if(fd){try{await fd.writeFile(raw);await fd.sync();}finally{await fd.close();}}
 if(!readBoundFile(path,65536).equals(raw))throw Error('Retained restart preparation differs.');
}
export function collectCloudRestartMarkers(loc,evidence){
 const raw=Object.fromEntries(markers.map(n=>[n,readBoundFile(join(loc.control,n),n==='cloud-recovery-pending.json'?65536:8192)]));
 const digests=Object.fromEntries(markers.map(n=>[n,hash(raw[n])]));
 if(digests['cloud-recovery-pending.json']!==evidence.holdDigest||digests['maintenance.json'].toUpperCase()+':'+digests['maintenance-shutdown.json'].toUpperCase()!==evidence.handoff.maintenanceDigest)throw Error('Restart marker binding differs.');
 return {raw,digests};
}
export async function prepareCloudOperationalRestart(client,{loc,project,recoveryId,scope,completion,assertStopped}={}){
 if(process.platform!=='win32'||loc?.platform!=='win32'||!process.env.LOCALAPPDATA||!same(loc.state,join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'))||!same(loc.control,join(loc.state,'desktop-control'))||!same(loc.runtime,join(loc.state,'runtime'))||scope?.recoveryId!==recoveryId||!hex(completion?.completionDigest)||!hex(completion?.revision)||typeof assertStopped!=='function')throw Error('Protected installed cloud restart preparation required.');
 const check=async()=>{await assertInstalledCloudClusterScope(client,scope);if(await assertStopped()!==true)throw Error('Cloud restart stopped proof unavailable.');return true;};
 await check();
 const evidence=readWindowsCloudRecoveryEvidence(loc.state,recoveryId),first=collectCloudRestartMarkers(loc,evidence);
 const review=async()=>{
  await check();
  const current=readWindowsCloudRecoveryEvidence(loc.state,recoveryId);
  if(current.holdDigest!==scope.holdDigest||!isDeepStrictEqual(current.handoff,evidence.handoff)||!isDeepStrictEqual(collectCloudRestartMarkers(loc,current).digests,first.digests))throw Error('Restart preparation binding changed.');
  const observation=await inspectCompletedCloudReadiness(loc,{recoveryId,project,revision:completion.revision,signal:scope.signal,assertProtected:check});
  const raw=readBoundFile(join(current.folder,'cloud-completed-readiness-'+observation.terminalDigest+'.json'),65536);
  if(!isDeepStrictEqual(JSON.parse(raw.toString('utf8')),observation)||hash(raw)!==completion.completionDigest||!isDeepStrictEqual({...observation,completionDigest:hash(raw)},completion))throw Error('Cloud readiness completion differs.');
  await assertPriorCloudProcessesExited({folder:current.folder,recoveryId,assertProtected:check});
  return observation;
 };
 const observation=await review();
 await verifyCloudRestartRollback(evidence.folder,evidence.admission,scope.signal,check);
 await review();
 for(const name of markers){await check();await retain(join(evidence.folder,'restart-archived-'+name),first.raw[name]);}
 const record={schema:1,kind:'windows-cloud-restart-preparation',recoveryId,project,runtime:loc.runtime,selection:observation.selection,database:observation.database,version:observation.version,releaseDigest:observation.releaseDigest,serverDigest:observation.serverDigest,holdDigest:observation.holdDigest,terminalDigest:observation.terminalDigest,completionDigest:completion.completionDigest,markers:first.digests,rollbackArchiveDigests:evidence.admission.archiveDigests,maintenanceRetained:true,connectionsDisabled:true,protectedReadinessVerified:true,startupAllowed:false,operationalRecoveryAuthorized:false,operationalReady:false};
 const raw=Buffer.from(JSON.stringify(record)+'\n'),path=join(evidence.folder,'cloud-restart-preparation-'+observation.terminalDigest+'.json');
 await retain(path,raw);await review();
 for(const name of markers)if(!readBoundFile(join(evidence.folder,'restart-archived-'+name),65536).equals(first.raw[name]))throw Error('Archived restart marker changed.');
 if(!readBoundFile(path,65536).equals(raw))throw Error('Restart preparation publication unconfirmed.');
 await check();return Object.freeze({...record,preparationDigest:hash(raw)});
}

// Read-only recovery of the final restart preparation, including an
// interrupted prefix of marker removal. No live launch grant is returned.
export async function inspectCloudOperationalPreparation(loc,{project,recoveryId,signal,assertProtected}={}){
 if(loc?.platform!=='win32'||!same(loc.control,join(loc.state,'desktop-control'))||!same(loc.runtime,join(loc.state,'runtime'))||!signal||typeof assertProtected!=='function')throw Error('Bound cloud operational preparation review required.');
 const check=async()=>{signal.throwIfAborted();if(await assertProtected()!==true)throw Error('Cloud operational preparation protection lost.');signal.throwIfAborted();return true;};
 await check();
 const evidence=readArchivedWindowsCloudRecoveryEvidence(loc.state,recoveryId);
 const journal=await inspectCloudCutoverJournal(evidence.folder,evidence.holdDigest);
 if(!['candidate-verified','previous-verified'].includes(journal.phase)||!hex(journal.previous))throw Error('Completed cloud selection unavailable.');
 const completionPath=join(evidence.folder,'cloud-completed-readiness-'+journal.previous+'.json'),prepPath=join(evidence.folder,'cloud-restart-preparation-'+journal.previous+'.json');
 const completionRaw=readBoundFile(completionPath,65536),prepRaw=readBoundFile(prepPath,65536);
 const completion=JSON.parse(completionRaw.toString('utf8'));
 const observation=await inspectArchivedCloudReadiness(loc,{recoveryId,project,revision:completion.revision,signal,assertProtected:check});
 if(!isDeepStrictEqual(completion,observation))throw Error('Retained cloud readiness completion differs.');
 const markerDigests=Object.fromEntries(markers.map(n=>[n,hash(readBoundFile(join(evidence.folder,'restart-archived-'+n),65536))]));
 const expected={schema:1,kind:'windows-cloud-restart-preparation',recoveryId,project,runtime:loc.runtime,selection:observation.selection,database:observation.database,version:observation.version,releaseDigest:observation.releaseDigest,serverDigest:observation.serverDigest,holdDigest:observation.holdDigest,terminalDigest:observation.terminalDigest,completionDigest:hash(completionRaw),markers:markerDigests,rollbackArchiveDigests:evidence.admission.archiveDigests,maintenanceRetained:true,connectionsDisabled:true,protectedReadinessVerified:true,startupAllowed:false,operationalRecoveryAuthorized:false,operationalReady:false};
 if(!isDeepStrictEqual(JSON.parse(prepRaw.toString('utf8')),expected)||!hex(expected.holdDigest)||markerDigests['cloud-recovery-pending.json']!==expected.holdDigest||markerDigests['maintenance.json'].toUpperCase()+':'+markerDigests['maintenance-shutdown.json'].toUpperCase()!==evidence.handoff.maintenanceDigest||!expected.rollbackArchiveDigests||Object.keys(expected.rollbackArchiveDigests).length!==4||!Object.values(expected.rollbackArchiveDigests).every(hex))throw Error('Retained restart preparation differs.');
 await check();
 if(!readBoundFile(completionPath,65536).equals(completionRaw)||!readBoundFile(prepPath,65536).equals(prepRaw)||!isDeepStrictEqual(readArchivedWindowsCloudRecoveryEvidence(loc.state,recoveryId),evidence))throw Error('Retained restart preparation changed.');
 return Object.freeze({...expected,preparationDigest:hash(prepRaw),markerPresence:Object.freeze({...evidence.markerPresence})});
}

// The closure must not reinterpret an old release authorization as applying
// to the replacement OID. Preserve its exact identity and the old database
// binding separately. This receipt is NOT yet a normal startup grant.
export async function retainCloudRestartAuthorization(client,{loc,project,recoveryId,scope,preparation,assertStopped}={}){
 if(process.platform!=='win32'||scope?.recoveryId!==recoveryId||!hex(preparation?.preparationDigest)||typeof assertStopped!=='function')throw Error('Protected cloud restart authorization required.');
 const check=async()=>{await assertInstalledCloudClusterScope(client,scope);if(await assertStopped()!==true)throw Error('Cloud restart stopped proof lost.');return true;};
 await check();
 const evidence=readWindowsCloudRecoveryEvidence(loc.state,recoveryId);
 const review=()=>inspectCloudOperationalPreparation(loc,{project,recoveryId,signal:scope.signal,assertProtected:check});
 const prepared=await review();
 if(!Object.values(prepared.markerPresence).every(v=>v===true)||prepared.preparationDigest!==preparation.preparationDigest||prepared.holdDigest!==scope.holdDigest)throw Error('Cloud authorization preparation differs.');
 const {markerPresence,...expected}=prepared;
 if(!isDeepStrictEqual(expected,preparation))throw Error('Cloud authorization preparation changed.');
 const previous=JSON.parse(evidence.pair.previous.binding.toString('utf8').replace(/^\uFEFF/,''));
 const originalDatabase={database:previous.database,databaseOid:previous.databaseOid,systemIdentifier:previous.systemIdentifier};
 const priorOptions={database:originalDatabase,project,version:prepared.version,serverDigest:prepared.serverDigest,assertProtected:check};
 const prior=await observePriorCloudOperationalRelease(loc,priorOptions);
 if(prior.mode==='managed-release'){
  for(const [name,digest] of [['installed-operational-release.json',prior.receiptDigest],['installed-selected-release.json',prior.pointerDigest]]){
   const raw=readBoundFile(join(loc.control,name),65536);
   if(hash(raw)!==digest)throw Error('Prior operational release changed.');
   await retain(join(evidence.folder,'restart-archived-'+name),raw);
  }
 }
 const record={schema:1,kind:'windows-cloud-restart-authorization-preparation',recoveryId,project,runtime:loc.runtime,version:prepared.version,releaseDigest:prepared.releaseDigest,serverDigest:prepared.serverDigest,originalDatabase,database:prepared.database,selection:prepared.selection,holdDigest:prepared.holdDigest,terminalDigest:prepared.terminalDigest,preparationDigest:prepared.preparationDigest,priorOperationalRelease:prior,markers:prepared.markers,activationAllowed:false,startupAllowed:false,operationalRecoveryAuthorized:false,operationalReady:false};
 const path=join(evidence.folder,'cloud-restart-authorization-'+record.terminalDigest+'.json'),raw=Buffer.from(JSON.stringify(record)+'\n');
 const verify=async()=>{
  await check();
  if(!isDeepStrictEqual(await review(),prepared)||!isDeepStrictEqual(await observePriorCloudOperationalRelease(loc,priorOptions),prior))throw Error('Cloud restart authorization evidence changed.');
  if(prior.mode==='managed-release')for(const [name,digest] of [['installed-operational-release.json',prior.receiptDigest],['installed-selected-release.json',prior.pointerDigest]])if(hash(readBoundFile(join(evidence.folder,'restart-archived-'+name),65536))!==digest)throw Error('Prior release archive changed.');
 };
 await verify();await retain(path,raw);await verify();
 if(!readBoundFile(path,65536).equals(raw))throw Error('Cloud restart authorization publication differs.');
 return Object.freeze({...record,authorizationDigest:hash(raw)});
}
