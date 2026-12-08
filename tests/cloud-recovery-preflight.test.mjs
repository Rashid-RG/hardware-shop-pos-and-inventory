import test from 'node:test';
import assert from 'node:assert/strict';
import {describeRecoveryPreflight,validCloudDrillReceipt,observeLocalRecoveryTarget,recoveryHandoffEvidenceBlockers} from '../scripts/cloud-recovery-preflight.mjs';
const counts=Object.fromEntries(['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'].map(k=>[k,'0']));
const copy={id:'12345678-1234-4123-8123-123456789abc',stem:'ars-fixture-with-uploads',verifiedAt:'2020-01-01T00:00:00Z',includesUploads:true};
const hashes={'archive.dump':'a'.repeat(64)};
const receipt={schema:1,kind:'cloud-recovery-drill',drillId:'12345678-1234-4123-8123-123456789abd',copyId:copy.id,stem:copy.stem,downloadVerifiedAt:copy.verifiedAt,testedAt:'2020-01-01T01:00:00Z',memberDigests:hashes,counts,uploadArchiveChecked:true,isolation:'separate-postgres-instance',restoreTestPassed:true,operationalRecoveryAuthorized:false};
test('drill evidence binds copy identity and exact members, never grants activation',()=>{
 assert.equal(validCloudDrillReceipt(receipt,copy,hashes),true);
 assert.equal(validCloudDrillReceipt({...receipt,operationalRecoveryAuthorized:true},copy,hashes),false);
 assert.equal(validCloudDrillReceipt(receipt,{...copy,id:'different'},hashes),false);
 assert.equal(validCloudDrillReceipt(receipt,copy,{'archive.dump':'b'.repeat(64)}),false);
});
test('existing business records are flagged, empty core counts never authorize cutover',()=>{
 const fresh=describeRecoveryPreflight(receipt,counts);
 assert.equal(fresh.existingCoreRecords,false);assert.equal(fresh.operationalRecoveryAuthorized,false);
 const active=describeRecoveryPreflight(receipt,{...counts,sales_transactions:'1'});
 assert.equal(active.existingCoreRecords,true);assert.equal(active.operationalRecoveryAuthorized,false);
 assert.ok(active.blockers.some(b=>/preserved/.test(b)));
 assert.equal(active.handoffEvidenceReady,false);
});
test('target observations are read only and release connection',async()=>{
 const sql=[];let released=false;
 const c={async query(q){sql.push(q);return {rows:[{count:'0'}]};},release(){released=true;}};
 assert.deepEqual(await observeLocalRecoveryTarget({connect:async()=>c},()=>true),counts);
 assert.match(sql[0],/REPEATABLE READ READ ONLY/);assert.equal(sql.at(-1),'ROLLBACK');assert.equal(released,true);
});

const verifiedIntegrity={
 packaging:{status:'structural-check-passed',negativeStock:'0',invalidSaleSnapshots:'0',invalidPurchaseSnapshots:'0',mixedStockModes:'0',invalidConfigurations:0,checkedConfigurations:0},
 accounting:{status:'structural-check-passed',journals:'0',unbalancedJournals:'0',orphanLines:'0'}
};
const verifiedSource={schema:1,sourceComparison:'all-public-tables-matched',tableCount:8,tableDigest:'a'.repeat(64),portableCatalog:{schema:2,profile:'restore-portable-v1',catalogDigest:'a'.repeat(64),sequenceDigest:'a'.repeat(64),catalogCount:20,sequenceCount:1}};
const verified={...receipt,businessIntegrity:verifiedIntegrity,sourceEvidence:verifiedSource};
test('complete isolated evidence permits handoff review only, not maintenance or activation',()=>{
 assert.deepEqual(recoveryHandoffEvidenceBlockers(verified),[]);
 const review=describeRecoveryPreflight(verified,counts);
 assert.equal(review.handoffEvidenceReady,true);
 assert.equal(review.operationalRecoveryAuthorized,false);
 assert.ok(review.blockers.some(b=>/final local rollback backup/.test(b)));
});
test('handoff review fails closed for incomplete or contradictory evidence',()=>{
 for(const patch of [
  {restoreTestPassed:false},{operationalRecoveryAuthorized:true},{isolation:'live'},
  {sourceEvidence:undefined},{sourceEvidence:{...verifiedSource,sourceComparison:'source-manifest-unavailable'}},
  {sourceEvidence:{...verifiedSource,tableDigest:'invalid'}},
  {businessIntegrity:undefined},{businessIntegrity:{...verifiedIntegrity,accounting:{status:'schema-incomplete'}}},
  {businessIntegrity:{...verifiedIntegrity,packaging:{...verifiedIntegrity.packaging,negativeStock:'1'}}},
  {uploadArchiveChecked:false}
 ]){
  const candidate={...verified,...patch};
  assert.ok(recoveryHandoffEvidenceBlockers(candidate).length>0);
  assert.equal(describeRecoveryPreflight(candidate,counts).handoffEvidenceReady,false);
  assert.equal(describeRecoveryPreflight(candidate,counts).operationalRecoveryAuthorized,false);
 }
});
