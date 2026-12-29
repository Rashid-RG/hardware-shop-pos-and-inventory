// Cloud downloads are not trusted SQL merely because checksums match.
// Run the existing disposable, networkless restore implementation, never
// against the operational cluster. A successful drill is not cutover approval.
import {dirname,basename} from 'node:path';
import {lstat,readFile} from 'node:fs/promises';
import {verifiedDownloadedRecovery} from './cloud-recovery-download.mjs';
import {runWindowsIsolatedRestore} from './writer-loss-windows-restore.mjs';
import {recoveryCopyDigests,retainCloudDrillReceipt} from './cloud-recovery-preflight.mjs';
import {inspectCloudRecoveryBusinessIntegrity,validRecoveryIntegrity} from './cloud-recovery-business-integrity.mjs';
import {restoredSourceEvidence,readRecoverySourceManifest} from './cloud-recovery-source-verification.mjs';
export function cloudRecoveryDrillSummary(result,copy,sha256){
 if(result?.restoreTestPassed!==true||result.liveRestoreApproved!==false||result.isolation!=='separate-postgres-instance'||result.liveVolumeMounted!==false||result.publishedPort!==false||result.sha256!==sha256||result.backup!==basename(copy.archive)||result.uploadArchiveChecked!==copy.includesUploads||!Number.isFinite(Date.parse(result.testedAt)))throw Error('Isolated restore evidence incomplete.');
 const counts={};
 for(const name of ['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments']){
  const n=result.counts?.[name];
  if(!Number.isSafeInteger(n)||n<0)throw Error('Restored count unavailable.');
  counts[name]=String(n);
 }
 return {success:true,target:'Disposable isolated PostgreSQL instance',counts:{products:counts.products,customers:counts.customers,sales:counts.sales_transactions},recordCounts:counts,packaging:result.businessIntegrity?.packaging||{status:'not-checked'},...(result.businessIntegrity?{businessIntegrity:result.businessIntegrity}:{}),includesUploads:copy.includesUploads,uploadArchiveChecked:result.uploadArchiveChecked,verifiedAt:result.testedAt,isolation:result.isolation,operationalRecoveryAuthorized:false};
}
export async function testDownloadedCloudRecovery({backupRoot,stem,id,stillAllowed,validatePackaging}){
 if(process.platform!=='win32'||!stillAllowed())throw Error('Installed Windows recovery required.');
 const copy=await verifiedDownloadedRecovery(backupRoot,stem,id);
 const sidecar=copy.archive+'.sha256',info=await lstat(sidecar);
 if(!info.isFile()||info.isSymbolicLink()||info.size>4096)throw Error('Backup checksum unavailable.');
 const sha256=(await readFile(sidecar,'utf8')).trim().split(/\s+/)[0].toLowerCase();
 if(!/^[a-f0-9]{64}$/.test(sha256)||!stillAllowed())throw Error('Backup protection changed.');
 const digests=await recoveryCopyDigests(copy);
 const manifest=await readRecoverySourceManifest(copy.archive,digests);
 if(!stillAllowed())throw Error('Host protection changed.');
 const result=await runWindowsIsolatedRestore(backupRoot,{state:'archive-integrity-matched',archive:basename(copy.archive),archiveSha256:sha256,uploadsIncluded:copy.includesUploads},{archiveDirectory:dirname(copy.archive),includeFingerprints:true,inspectBusiness:query=>inspectCloudRecoveryBusinessIntegrity(query,validatePackaging)});
 if(!stillAllowed())throw Error('Host protection changed during recovery.');
 if(!validRecoveryIntegrity(result.businessIntegrity))throw Error('Business integrity observations unavailable.');
 const sourceEvidence=restoredSourceEvidence(result,manifest);
 const summary={...cloudRecoveryDrillSummary(result,copy,sha256),sourceEvidence};
 const drillId=await retainCloudDrillReceipt(backupRoot,copy,summary,digests,stillAllowed);
 return {...summary,drillId,stem:copy.stem,copyId:copy.id};
}
