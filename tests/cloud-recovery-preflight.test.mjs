import test from 'node:test';
import assert from 'node:assert/strict';
import {describeRecoveryPreflight,validCloudDrillReceipt,observeLocalRecoveryTarget} from '../scripts/cloud-recovery-preflight.mjs';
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
 assert.match(active.blockers[0],/preserved/);
});
test('target observations are read only and release connection',async()=>{
 const sql=[];let released=false;
 const c={async query(q){sql.push(q);return {rows:[{count:'0'}]};},release(){released=true;}};
 assert.deepEqual(await observeLocalRecoveryTarget({connect:async()=>c},()=>true),counts);
 assert.match(sql[0],/REPEATABLE READ READ ONLY/);assert.equal(sql.at(-1),'ROLLBACK');assert.equal(released,true);
});
