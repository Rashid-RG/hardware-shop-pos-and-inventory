// Compare the restored public-table contents against the source snapshot
// manifest when one exists. Legacy archives have no independent source proof.
import {createHash} from 'node:crypto';
import {basename} from 'node:path';
import {lstat,readFile} from 'node:fs/promises';
import {assertFingerprintMatch,validRecoveryCatalog} from './uninstall-table-fingerprints.mjs';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const core=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
export function restoredSourceEvidence(result,manifest){
 const tables=result?.tableFingerprints;
 if(!object(tables)||!validRecoveryCatalog(result.portableCatalog)||result.portableCatalog.schema!==2||result.portableCatalog.profile!=='restore-portable-v1')throw Error('Restored fingerprint evidence missing.');
 const names=Object.keys(tables).sort();
 if(!names.length||names.length>10000||!core.every(k=>Object.hasOwn(tables,k)&&Number.isSafeInteger(result.counts?.[k])&&tables[k].rows===result.counts[k]))throw Error('Restored table inventory incomplete.');
 const entries=names.map(name=>{
  const item=tables[name];
  if(!name||!object(item)||!Number.isSafeInteger(item.rows)||item.rows<0||!hex(item.sha256))throw Error('Invalid restored table fingerprint.');
  return [name,item.rows,item.sha256];
 });
 const digest=createHash('sha256').update(JSON.stringify(entries)).digest('hex');
 if(manifest!==null){
  if(!object(manifest)||manifest.version!==1||manifest.archive!==result.backup||manifest.dumpSha256!==result.sha256||!object(manifest.tables))throw Error('Source snapshot manifest differs from archive.');
  assertFingerprintMatch(manifest.tables,tables);
 }
 return {schema:1,sourceComparison:manifest===null?'source-manifest-unavailable':'all-public-tables-matched',tableCount:names.length,tableDigest:digest,portableCatalog:result.portableCatalog};
}
export function validRestoredSourceEvidence(value){
 return value?.schema===1&&['source-manifest-unavailable','all-public-tables-matched'].includes(value.sourceComparison)&&Number.isSafeInteger(value.tableCount)&&value.tableCount>=core.length&&value.tableCount<=10000&&hex(value.tableDigest)&&validRecoveryCatalog(value.portableCatalog)&&value.portableCatalog.schema===2&&value.portableCatalog.profile==='restore-portable-v1';
}
export async function readRecoverySourceManifest(archive,expectedDigests){
 if(!basename(archive).includes('-v2-'))return null;
 const path=archive.slice(0,-5)+'.manifest.json',name=basename(path);
 const info=await lstat(path);
 if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>16777216||!hex(expectedDigests[name]))throw Error('Invalid source snapshot manifest.');
 const raw=await readFile(path);
 if(raw.length!==info.size||createHash('sha256').update(raw).digest('hex')!==expectedDigests[name])throw Error('Source snapshot manifest changed.');
 return JSON.parse(raw.toString('utf8'));
}
