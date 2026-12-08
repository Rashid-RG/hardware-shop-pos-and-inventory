// A verified rollback candidate is NOT the final quiesced rollback backup.
 // No live database writes, startup authorization, or database switching.
import {randomUUID} from 'node:crypto';
import {lstat,realpath,mkdir,open,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyBackup} from './verify-backup.mjs';
import {recoveryMembers} from './cloud-recovery-download.mjs';
import {readCloudDrillReceipt} from './cloud-recovery-preflight.mjs';
import {runWindowsIsolatedRestore} from './writer-loss-windows-restore.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export function sameRollbackDatabase(a,b){
 return a?.database==='hardware_pos_ars'&&b?.database===a.database&&typeof a.system_identifier==='string'&&/^\d+$/.test(a.system_identifier)&&a.system_identifier===b.system_identifier&&typeof a.database_oid==='string'&&/^\d+$/.test(a.database_oid)&&a.database_oid===b.database_oid;
}
export function rollbackCandidateEvidence({receipt,archive,sha256,identity,afterIdentity,result}){
 if(!sameRollbackDatabase(identity,afterIdentity)||!hex(sha256)||typeof archive!=='string'||!/^ars-hardware_pos_ars-[a-z0-9_-]+-with-uploads\.dump$/i.test(archive)||!receipt?.drillId||result?.backup!==archive||result.sha256!==sha256||result.restoreTestPassed!==true||result.liveRestoreApproved!==false||result.isolation!=='separate-postgres-instance'||result.liveVolumeMounted!==false||result.publishedPort!==false||result.uploadArchiveChecked!==true||!Number.isFinite(Date.parse(result.testedAt)))throw Error('Rollback candidate not verified.');
 const counts={};
 for(const k of ['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments']){
  if(!Number.isSafeInteger(result.counts?.[k])||result.counts[k]<0)throw Error('Rollback candidate count unavailable.');
  counts[k]=result.counts[k];
 }
 return {schema:1,kind:'cloud-recovery-rollback-candidate',drillId:receipt.drillId,copyId:receipt.copyId,stem:receipt.stem,database:identity,archive,archiveSha256:sha256,testedAt:result.testedAt,counts,isolatedRestorePassed:true,uploadsArchiveChecked:true,quiesced:false,finalRollbackBackupVerified:false,operationalRecoveryAuthorized:false};
}
export async function prepareCloudRecoveryRollback({backupRoot,stem,id,drillId,readIdentity,createLocalBackup,stillAllowed}){
 if(process.platform!=='win32'||!stillAllowed())throw Error('Installed Windows recovery required.');
 const receipt=await readCloudDrillReceipt(backupRoot,stem,id,drillId);
 const identity=await readIdentity();
 if(!sameRollbackDatabase(identity,identity)||!stillAllowed())throw Error('Destination identity unavailable.');
 const local=await createLocalBackup(),archive=local?.archive;
 if(typeof archive!=='string'||!/^ars-hardware_pos_ars-[a-z0-9_-]+-with-uploads\.dump$/i.test(archive))throw Error('Complete destination rollback archive required.');
 const root=await realpath(backupRoot);
 const members=recoveryMembers(archive.slice(0,-5));
 for(const member of members){
  const p=join(root,member),stat=await lstat(p);
  if(!stat.isFile()||stat.isSymbolicLink()||!samePath(await realpath(p),p))throw Error('Invalid rollback member.');
 }
 const file=join(root,archive);
 await verifyBackup(file);
 const checksum=await lstat(file+'.sha256');
 if(checksum.size>4096)throw Error('Invalid rollback checksum.');
 const sha256=(await readFile(file+'.sha256','utf8')).trim().split(/\s+/)[0].toLowerCase();
 if(!hex(sha256)||!stillAllowed())throw Error('Rollback protection changed.');
 const result=await runWindowsIsolatedRestore(root,{state:'archive-integrity-matched',archive,archiveSha256:sha256,uploadsIncluded:true},{archiveDirectory:root});
 await verifyBackup(file);
 const latest=(await readFile(file+'.sha256','utf8')).trim().split(/\s+/)[0].toLowerCase();
 if(latest!==sha256||!stillAllowed())throw Error('Rollback archive changed.');
 await readCloudDrillReceipt(backupRoot,stem,id,drillId);
 const record=rollbackCandidateEvidence({receipt,archive,sha256,identity,afterIdentity:await readIdentity(),result});
 if(!stillAllowed())throw Error('Recovery protection changed.');
 const dir=join(root,'cloud-recovery-rollback-candidates');
 await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const info=await lstat(dir);
 if(!info.isDirectory()||info.isSymbolicLink()||!samePath(await realpath(dir),dir))throw Error('Invalid rollback evidence directory.');
 const candidateId=randomUUID(),target=await open(join(dir,candidateId+'.json'),'wx',0o600);
 try{await target.writeFile(JSON.stringify({...record,candidateId}));await target.sync();}finally{await target.close();}
 return {success:true,candidateId,archive,testedAt:record.testedAt,counts:record.counts,quiesced:false,finalRollbackBackupVerified:false,operationalRecoveryAuthorized:false};
}
