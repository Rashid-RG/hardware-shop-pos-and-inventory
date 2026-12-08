import test from 'node:test';
import assert from 'node:assert/strict';
import {restoredSourceEvidence,validRestoredSourceEvidence,readRecoverySourceManifest} from '../scripts/cloud-recovery-source-verification.mjs';
const names=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
const sha256='a'.repeat(64),backup='ars-mint-20261208T100000Z-'+ 'b'.repeat(32)+'-v2-with-uploads.dump';
const tables=Object.fromEntries(names.map(k=>[k,{rows:1,sha256}]));
const result={backup,sha256,counts:Object.fromEntries(names.map(k=>[k,1])),tableFingerprints:tables,portableCatalog:{schema:2,profile:'restore-portable-v1',catalogDigest:sha256,sequenceDigest:sha256,catalogCount:20,sequenceCount:1}};
const manifest={version:1,archive:backup,dumpSha256:sha256,tables};
test('all restored public table fingerprints match the source manifest',()=>{
 const evidence=restoredSourceEvidence(result,manifest);
 assert.equal(evidence.sourceComparison,'all-public-tables-matched');
 assert.equal(evidence.tableCount,names.length);
 assert.equal(validRestoredSourceEvidence(evidence),true);
 const reversed=Object.fromEntries(Object.entries(tables).reverse());
 assert.equal(restoredSourceEvidence({...result,tableFingerprints:reversed},manifest).tableDigest,evidence.tableDigest);
});
test('a single changed row fingerprint, missing table or wrong archive fails closed',()=>{
 assert.throws(()=>restoredSourceEvidence(result,{...manifest,tables:{...tables,products:{rows:1,sha256:'c'.repeat(64)}}}));
 assert.throws(()=>restoredSourceEvidence(result,{...manifest,tables:{products:tables.products}}));
 assert.throws(()=>restoredSourceEvidence(result,{...manifest,archive:'other.dump'}));
 assert.throws(()=>restoredSourceEvidence({...result,counts:{...result.counts,products:2}},manifest));
});
test('legacy backup has only restored observation, never a claimed source match',async()=>{
 const evidence=restoredSourceEvidence(result,null);
 assert.equal(evidence.sourceComparison,'source-manifest-unavailable');
 assert.equal(validRestoredSourceEvidence(evidence),true);
 assert.equal(await readRecoverySourceManifest('ars-legacy-with-uploads.dump',{}),null);
});
