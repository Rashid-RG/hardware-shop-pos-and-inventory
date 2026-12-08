// Advisory recovery planning. Never switches a database, authorizes startup,
// deletes business data, grants a writer lease or changes the installed runtime.
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,realpath,mkdir,open,readFile} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {recoveryMembers,verifiedDownloadedRecovery} from './cloud-recovery-download.mjs';
import {validRecoveryIntegrity} from './cloud-recovery-business-integrity.mjs';
import {validRestoredSourceEvidence} from './cloud-recovery-source-verification.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const countNames=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
async function digestFile(p){
 const a=await lstat(p);
 if(!a.isFile()||a.isSymbolicLink()||!samePath(await realpath(p),p))throw Error('Invalid recovery evidence member.');
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(p))hash.update(chunk);
 const b=await lstat(p);
 if(a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size||a.mtimeMs!==b.mtimeMs||a.ctimeMs!==b.ctimeMs)throw Error('Recovery evidence changed.');
 return hash.digest('hex');
}
export async function recoveryCopyDigests(copy){
 const members=recoveryMembers(copy.stem);
 if(basename(copy.archive)!==members[0])throw Error('Invalid recovery archive identity.');
 const folder=dirname(copy.archive),digests={};
 for(const name of [...members,'recovery-receipt.json'])digests[name]=await digestFile(join(folder,name));
 return digests;
}
async function receiptFolder(root,create=false){
 const canonical=await realpath(root),folder=join(canonical,'cloud-recovery-drills');
 if(create)await mkdir(folder,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const stat=await lstat(folder);
 if(!stat.isDirectory()||stat.isSymbolicLink()||!samePath(await realpath(folder),folder))throw Error('Invalid drill evidence storage.');
 return folder;
}
export function validCloudDrillReceipt(r,copy,digests){
 if(!r||r.schema!==1||r.kind!=='cloud-recovery-drill'||!uuid(r.drillId)||r.copyId!==copy.id||r.stem!==copy.stem||r.downloadVerifiedAt!==copy.verifiedAt||r.restoreTestPassed!==true||r.operationalRecoveryAuthorized!==false||r.isolation!=='separate-postgres-instance'||r.uploadArchiveChecked!==copy.includesUploads||typeof r.testedAt!=='string'||!Number.isFinite(Date.parse(r.testedAt))||Date.parse(r.testedAt)<Date.parse(copy.verifiedAt)||Date.parse(r.testedAt)>Date.now()||!same(r.memberDigests,digests))return false;
 return (r.sourceEvidence===undefined||validRestoredSourceEvidence(r.sourceEvidence))&&(r.businessIntegrity===undefined||validRecoveryIntegrity(r.businessIntegrity))&&countNames.every(k=>typeof r.counts?.[k]==='string'&&/^\d+$/.test(r.counts[k]))&&Object.values(digests).every(hex);
}
export async function retainCloudDrillReceipt(root,copy,summary,digests,stillAllowed){
 if(!stillAllowed()||summary?.success!==true||summary.operationalRecoveryAuthorized!==false||summary.isolation!=='separate-postgres-instance')throw Error('Cloud drill not verified.');
 const latest=await recoveryCopyDigests(await verifiedDownloadedRecovery(root,copy.stem,copy.id));
 if(!same(latest,digests)||!stillAllowed())throw Error('Cloud recovery copy changed.');
 const r={schema:1,kind:'cloud-recovery-drill',drillId:randomUUID(),copyId:copy.id,stem:copy.stem,downloadVerifiedAt:copy.verifiedAt,testedAt:summary.verifiedAt,memberDigests:digests,counts:summary.recordCounts,...(summary.businessIntegrity?{businessIntegrity:summary.businessIntegrity}:{}),...(summary.sourceEvidence?{sourceEvidence:summary.sourceEvidence}:{}),uploadArchiveChecked:summary.uploadArchiveChecked,isolation:summary.isolation,restoreTestPassed:true,operationalRecoveryAuthorized:false};
 if(!validCloudDrillReceipt(r,copy,digests))throw Error('Invalid drill receipt.');
 const folder=await receiptFolder(root,true);
 if(!stillAllowed())throw Error('Recovery protection changed.');
 const file=await open(join(folder,r.drillId+'.json'),'wx',0o600);
 try{await file.writeFile(JSON.stringify(r));await file.sync();}finally{await file.close();}
 return r.drillId;
}
export async function readCloudDrillReceipt(root,stem,id,drillId){
 if(!uuid(drillId))throw Error('Invalid recovery drill identifier.');
 const copy=await verifiedDownloadedRecovery(root,stem,id);
 const folder=await receiptFolder(root),p=join(folder,drillId+'.json'),s=await lstat(p);
 if(!s.isFile()||s.isSymbolicLink()||s.size<1||s.size>65536||!samePath(await realpath(p),p))throw Error('Invalid recovery drill evidence.');
 const r=JSON.parse(await readFile(p,'utf8'));
 if(r.drillId!==drillId||!validCloudDrillReceipt(r,copy,await recoveryCopyDigests(copy)))throw Error('Recovery drill evidence changed.');
 return r;
}
// Evidence-only admission to a future maintenance handoff. This is not an
// authorization to drain the application, take over the writer or restore data.
export function recoveryHandoffEvidenceBlockers(receipt){
 const blockers=[];
 if(receipt?.restoreTestPassed!==true||receipt.operationalRecoveryAuthorized!==false||receipt.isolation!=='separate-postgres-instance')
  blockers.push('A verified isolated recovery drill is required.');
 if(!validRestoredSourceEvidence(receipt?.sourceEvidence)||receipt.sourceEvidence.sourceComparison!=='all-public-tables-matched')
  blockers.push('Original source table fingerprints are unavailable or incomplete; independent source comparison is not established.');
 const integrity=receipt?.businessIntegrity;
 if(!validRecoveryIntegrity(integrity)||integrity.packaging.status!=='structural-check-passed'||integrity.accounting.status!=='structural-check-passed')
  blockers.push('Restored accounting and shared-stock structural checks must both pass before maintenance handoff.');
 if(receipt?.uploadArchiveChecked!==true)
  blockers.push('Complete uploaded-file archive coverage is required for automatic maintenance handoff.');
 return blockers;
}
// Counts are useful for warning the operator, not for declaring an empty
// database: other tables, uploaded files and settings may still contain data.
export function describeRecoveryPreflight(receipt,currentCounts){
 const counts={};
 for(const k of countNames){
  const v=currentCounts?.[k];
  if(typeof v!=='string'||!/^\d+$/.test(v))throw Error('Local database observation unavailable.');
  counts[k]=v;
 }
 const existingCoreRecords=Object.values(counts).some(v=>BigInt(v)>0n);
 return {state:'preflight-observed',drillId:receipt.drillId,restoredCounts:receipt.counts,currentCounts:counts,existingCoreRecords,archiveIncludesUploads:receipt.uploadArchiveChecked,businessIntegrity:receipt.businessIntegrity||null,sourceEvidence:receipt.sourceEvidence||null,handoffEvidenceReady:recoveryHandoffEvidenceBlockers(receipt).length===0,blockers:[...recoveryHandoffEvidenceBlockers(receipt),...(existingCoreRecords?['Existing core business records must be preserved.']:[]),'Exclusive maintenance and final local rollback backup have not been established.','Full restored accounting, shared-stock, uploaded-file and application readiness checks are required.','Operational activation is not enabled.'],operationalRecoveryAuthorized:false};
}
export async function observeLocalRecoveryTarget(pool,allowed){
 if(!allowed())throw Error('Host protection changed.');
 const c=await pool.connect();
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await c.query("SET LOCAL statement_timeout='5s'");
  await c.query("SET LOCAL lock_timeout='1s'");
  const counts={};
  for(const k of countNames){
   if(!allowed())throw Error('Host protection changed.');
   counts[k]=(await c.query('SELECT count(*)::text AS count FROM public."'+k+'"')).rows[0]?.count;
  }
  await c.query('ROLLBACK');
  if(!allowed())throw Error('Host protection changed.');
  return counts;
 }catch(error){await c.query('ROLLBACK').catch(()=>{});throw error;}finally{c.release();}
}
