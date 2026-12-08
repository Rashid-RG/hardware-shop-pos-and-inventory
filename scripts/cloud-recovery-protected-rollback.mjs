// Internal recovery stage. Caller MUST retain the Windows maintenance session
// and table fence throughout. Never switches databases or authorizes startup.
import {createHash} from 'node:crypto';
import {basename,join,resolve,isAbsolute} from 'node:path';
import {lstat,realpath,open,readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {readCloudDrillReceipt,recoveryHandoffEvidenceBlockers} from './cloud-recovery-preflight.mjs';
import {readProtectedMaintenanceClusterIdentity,assertMaintenanceClusterMatch} from './maintenance-cluster-identity.mjs';
import {runVerifiedInstalledWindowsBackup} from './windows-verified-installed-backup.mjs';
import {runWindowsIsolatedRestore} from './writer-loss-windows-restore.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {fingerprintPublicTables,assertFingerprintMatch,fingerprintRecoveryCatalog,compareRecoveryCatalog,fingerprintRecoveryUploads,compareRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {observeWindowsUploadArchiveDirectory} from './writer-loss-archive-uploads.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const archivePattern=/^ars-hardware_pos_ars-[a-z0-9_-]+-with-uploads\.dump$/;
export function verifyFinalRollbackSnapshot({backup,restored,before,after,beforeCatalog,afterCatalog}){
 if(!backup||!archivePattern.test(basename(backup.archive||''))||!hex(backup.sha256)||restored?.backup!==basename(backup.archive)||restored.sha256!==backup.sha256||restored.restoreTestPassed!==true||restored.liveRestoreApproved!==false||restored.isolation!=='separate-postgres-instance'||restored.liveVolumeMounted!==false||restored.publishedPort!==false||restored.uploadArchiveChecked!==true)throw Error('Final rollback restore evidence incomplete.');
 assertFingerprintMatch(before,after);
 assertFingerprintMatch(before,restored.tableFingerprints);
 if(beforeCatalog?.schema!==2||beforeCatalog.profile!=='restore-portable-v1'||compareRecoveryCatalog(beforeCatalog,afterCatalog)!=='matched'||compareRecoveryCatalog(beforeCatalog,restored.portableCatalog)!=='matched')throw Error('Final rollback catalog or sequences differ.');
 return {archive:basename(backup.archive),archiveSha256:backup.sha256,tableCount:Object.keys(before).length,tableDigest:createHash('sha256').update(JSON.stringify(Object.entries(before).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex'),portableCatalog:beforeCatalog,isolatedRestorePassed:true,allPublicTablesMatched:true,uploadArchiveReadable:true,operationalRecoveryAuthorized:false,continuousExclusionVerified:false};
}
export function verifyRollbackUploadInventory(before,archived,after){
 if(compareRecoveryUploads(before,archived)!=='matched'||compareRecoveryUploads(before,after)!=='matched')throw Error('Local uploaded-file rollback inventory differs.');
 return Object.freeze({...before});
}
export async function prepareProtectedCloudRollback(client,scope,{root,backupRoot,uploadsRoot,destination,stem,id,drillId}={}){
 if(process.platform!=='win32'||scope?.owner?.database!=='hardware_pos_ars'||!scope.signal||typeof scope.assertActive!=='function'||![root,backupRoot,uploadsRoot,destination].every(p=>typeof p==='string'&&isAbsolute(p)))throw Error('Protected installed Windows scope required.');
 const check=async()=>{await scope.assertActive();scope.signal.throwIfAborted();};
 await check();
 const initial=await readCloudDrillReceipt(backupRoot,stem,id,drillId);
 if(recoveryHandoffEvidenceBlockers(initial).length)throw Error('Cloud recovery handoff evidence incomplete.');
 const identity=await readProtectedMaintenanceClusterIdentity(client,scope);
 const folder=resolve(destination),stat=await lstat(folder);
 if(!stat.isDirectory()||stat.isSymbolicLink()||(await realpath(folder)).toLowerCase()!==folder.toLowerCase())throw Error('Invalid final rollback directory.');
 const beforeUploads=await fingerprintRecoveryUploads(uploadsRoot,{signal:scope.signal});
 await check();
 const before=await fingerprintPublicTables(client);
 const beforeCatalog=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
 await check();
 const backup=await runVerifiedInstalledWindowsBackup(client,scope,{root,destination:folder});
 if(!archivePattern.test(basename(backup.archive))||backup.archive.toLowerCase()!==join(folder,basename(backup.archive)).toLowerCase())throw Error('Full local rollback backup required.');
 await verifyBackup(backup.archive,{signal:scope.signal});
 await check();
 const restored=await runWindowsIsolatedRestore(root,{state:'archive-integrity-matched',archive:basename(backup.archive),archiveSha256:backup.sha256,uploadsIncluded:true},{archiveDirectory:folder,includeFingerprints:true});
 await check();
 await verifyBackup(backup.archive,{signal:scope.signal});
 const zipName=basename(backup.archive).slice(0,-5)+'-uploads.zip';
 const checksumPath=join(folder,zipName+'.sha256');
 const checksumInfo=await lstat(checksumPath);
 if(!checksumInfo.isFile()||checksumInfo.isSymbolicLink()||checksumInfo.size>4096||(await realpath(checksumPath)).toLowerCase()!==checksumPath.toLowerCase())throw Error('Invalid rollback upload checksum.');
 const uploadArchiveDigest=(await readFile(checksumPath,'utf8')).trim().split(/\s+/)[0].toLowerCase();
 if(!hex(uploadArchiveDigest))throw Error('Rollback upload digest unavailable.');
 const archivedUploads=await observeWindowsUploadArchiveDirectory(folder,{archive:basename(backup.archive),inventory:{[zipName]:uploadArchiveDigest}});
 await check();
 const afterUploads=await fingerprintRecoveryUploads(uploadsRoot,{signal:scope.signal});
 const originalUploads=verifyRollbackUploadInventory(beforeUploads,archivedUploads,afterUploads);
 await check();
 const after=await fingerprintPublicTables(client);
 const afterCatalog=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
 const verified=verifyFinalRollbackSnapshot({backup,restored,before,after,beforeCatalog,afterCatalog});
 assertMaintenanceClusterMatch(identity,await readProtectedMaintenanceClusterIdentity(client,scope));
 if(!isDeepStrictEqual(initial,await readCloudDrillReceipt(backupRoot,stem,id,drillId)))throw Error('Selected cloud recovery evidence changed.');
 await check();
 // Receipt records a tested snapshot, not durable exclusion after this scope ends.
 const receipt={schema:1,kind:'cloud-recovery-protected-rollback-observation',drillId,copyId:id,stem,database:identity,createdAt:new Date().toISOString(),...verified,originalUploads,uploadArchiveDigest,finalRollbackBackupVerified:false};
 const file=await open(join(folder,'cloud-recovery-protected-rollback.json'),'wx',0o600);
 try{await file.writeFile(JSON.stringify(receipt)+'\n');await file.sync();}finally{await file.close();}
 await check();
 return Object.freeze(receipt);
}
