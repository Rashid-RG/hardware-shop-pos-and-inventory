// Read-only admission for installed cloud cutover. A prior rollback observation
// does not prove that the original database and files are still unchanged.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {basename,join,isAbsolute} from 'node:path';
import {lstat,realpath,open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {validRecoveryCatalog,compareRecoveryCatalog,compareRecoveryUploads,validRecoveryUploads,fingerprintPublicTables,fingerprintRecoveryCatalog,fingerprintRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {readCloudDrillReceipt,recoveryHandoffEvidenceBlockers} from './cloud-recovery-preflight.mjs';
import {readProtectedMaintenanceClusterIdentity,assertMaintenanceClusterMatch} from './maintenance-cluster-identity.mjs';
import {verifyBackup} from './verify-backup.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
export function rollbackTableDigest(tables){
 if(!tables||typeof tables!=='object'||Array.isArray(tables)||!Object.keys(tables).length||Object.values(tables).some(v=>!Number.isSafeInteger(v?.rows)||v.rows<0||!hex(v.sha256)))throw Error('Invalid rollback table inventory.');
 return hash(JSON.stringify(Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0)));
}
export function validateCloudCutoverAdmission({receipt,drill,identity,tables,catalog,originalUploads,stagedUploads,archiveDigests,maintenanceDigest,configDigest}={}){
 if(receipt?.schema!==1||receipt.kind!=='cloud-recovery-protected-rollback-observation'||receipt.sharedProtectionScopeObserved!==true||receipt.operationalRecoveryAuthorized!==false||receipt.finalRollbackBackupVerified!==false||receipt.continuousExclusionVerified!==false||receipt.isolatedRestorePassed!==true||receipt.allPublicTablesMatched!==true||receipt.uploadArchiveReadable!==true||!uuid(receipt.copyId)||!uuid(receipt.drillId)||!/^ars-hardware_pos_ars-[a-z0-9_-]+-with-uploads\.dump$/.test(receipt.archive||'')||!hex(receipt.archiveSha256)||!hex(receipt.uploadArchiveDigest)||!hex(receipt.tableDigest)||!validRecoveryCatalog(receipt.portableCatalog)||receipt.portableCatalog.schema!==2||receipt.portableCatalog.profile!=='restore-portable-v1'||!validRecoveryUploads(receipt.originalUploads)||receipt.stagedUploads?.stagedFilesMatched!==true||receipt.stagedUploads.operationalUploadsChanged!==false||receipt.stagedUploads.operationalRecoveryAuthorized!==false||!validRecoveryUploads(receipt.stagedUploads.inventory)||!hex(receipt.stagedUploads.archiveDigest))throw Error('Incomplete protected rollback observation.');
 if(!/^[A-F0-9]{64}:[A-F0-9]{64}$/.test(maintenanceDigest||'')||! /^[A-F0-9]{64}$/.test(configDigest||'')||receipt.maintenanceDigest!==maintenanceDigest||receipt.configDigest!==configDigest)throw Error('Maintenance or configuration binding changed.');
 if(recoveryHandoffEvidenceBlockers(drill).length||drill.drillId!==receipt.drillId||drill.copyId!==receipt.copyId||drill.stem!==receipt.stem||drill.memberDigests?.[receipt.stem+'-uploads.zip']!==receipt.stagedUploads.archiveDigest)throw Error('Selected cloud recovery evidence changed.');
 assertMaintenanceClusterMatch(receipt.database,identity);
 if(receipt.tableCount!==Object.keys(tables||{}).length||receipt.tableDigest!==rollbackTableDigest(tables)||compareRecoveryCatalog(receipt.portableCatalog,catalog)!=='matched')throw Error('Original database changed after rollback preparation.');
 if(compareRecoveryUploads(receipt.originalUploads,originalUploads)!=='matched'||compareRecoveryUploads(receipt.stagedUploads.inventory,stagedUploads)!=='matched')throw Error('Recovery upload inventory changed.');
 const zip=receipt.archive.slice(0,-5)+'-uploads.zip';
 if(archiveDigests?.[receipt.archive]!==receipt.archiveSha256||archiveDigests?.[zip]!==receipt.uploadArchiveDigest||Object.keys(archiveDigests).length!==4||![receipt.archive+'.sha256',zip+'.sha256'].every(n=>hex(archiveDigests[n])))throw Error('Retained rollback archive changed.');
 return Object.freeze({schema:1,kind:'windows-cloud-cutover-admission',copyId:receipt.copyId,drillId:receipt.drillId,stem:receipt.stem,database:identity,maintenanceDigest,configDigest,archiveDigests,originalTableDigest:receipt.tableDigest,sourceEvidence:drill.sourceEvidence,originalUploads,stagedUploads,operationalRecoveryAuthorized:false,startupAllowed:false,continuousExclusionVerified:false});
}
async function boundFile(path,signal,read=false){
 signal.throwIfAborted();
 const st=await lstat(path);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!same(await realpath(path),path)||read&&(st.size<1||st.size>65536))throw Error('Invalid retained recovery member.');
 const fd=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(st,await fd.stat()))throw Error('Recovery member replaced.');
  let result;
  if(read)result=await fd.readFile();
  else{const h=createHash('sha256');for await(const chunk of fd.createReadStream({autoClose:false})){signal.throwIfAborted();h.update(chunk);}result=h.digest('hex');}
  if(!stable(st,await fd.stat())||!stable(st,await lstat(path)))throw Error('Recovery member changed.');
  return result;
 }finally{await fd.close();}
}
export async function observeWindowsCloudCutoverAdmission(client,scope,{destination,backupRoot,uploadsRoot,maintenanceDigest,configDigest}={}){
 if(process.platform!=='win32'||scope?.owner?.database!=='hardware_pos_ars'||!scope.signal||typeof scope.assertActive!=='function'||![destination,backupRoot,uploadsRoot].every(p=>typeof p==='string'&&isAbsolute(p)))throw Error('Protected installed Windows scope required.');
 const check=async()=>{scope.signal.throwIfAborted();await scope.assertActive();scope.signal.throwIfAborted();};
 await check();
 const path=join(destination,'cloud-recovery-maintenance-binding.json'),raw=await boundFile(path,scope.signal,true),receipt=JSON.parse(raw.toString('utf8'));
 if(!/^ars-hardware_pos_ars-[a-z0-9_-]+-with-uploads\.dump$/.test(receipt.archive||'')||basename(receipt.archive)!==receipt.archive)throw Error('Invalid rollback archive selection.');
 const original=JSON.parse((await boundFile(join(destination,'cloud-recovery-protected-rollback.json'),scope.signal,true)).toString('utf8'));
 if(!isDeepStrictEqual(original,Object.fromEntries(Object.keys(original).map(k=>[k,receipt[k]]))))throw Error('Rollback observation changed.');
 const drill=await readCloudDrillReceipt(backupRoot,receipt.stem,receipt.copyId,receipt.drillId);
 const identity=await readProtectedMaintenanceClusterIdentity(client,scope);
 const tables=await fingerprintPublicTables(client),catalog=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
 await check();
 const originalUploads=await fingerprintRecoveryUploads(uploadsRoot,{signal:scope.signal});
 const stagedUploads=await fingerprintRecoveryUploads(join(destination,'candidate-uploads'),{signal:scope.signal});
 const zip=receipt.archive.slice(0,-5)+'-uploads.zip',archiveDigests={};
 await verifyBackup(join(destination,receipt.archive),{signal:scope.signal});
 for(const name of [receipt.archive,receipt.archive+'.sha256',zip,zip+'.sha256'])archiveDigests[name]=await boundFile(join(destination,name),scope.signal);
 const result=validateCloudCutoverAdmission({receipt,drill,identity,tables,catalog,originalUploads,stagedUploads,archiveDigests,maintenanceDigest,configDigest});
 if(!(await boundFile(path,scope.signal,true)).equals(raw)||!isDeepStrictEqual(drill,await readCloudDrillReceipt(backupRoot,receipt.stem,receipt.copyId,receipt.drillId)))throw Error('Recovery admission evidence changed.');
 await check();return result;
}
