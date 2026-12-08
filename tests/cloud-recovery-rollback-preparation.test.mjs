import test from 'node:test';
import assert from 'node:assert/strict';
import {sameRollbackDatabase,rollbackCandidateEvidence} from '../scripts/cloud-recovery-rollback-preparation.mjs';
const identity={database:'hardware_pos_ars',system_identifier:'123',database_oid:'456'};
const archive='ars-hardware_pos_ars-20261209-100000-000-'+ 'a'.repeat(32)+'-with-uploads.dump',sha256='b'.repeat(64);
const receipt={drillId:'drill',copyId:'copy',stem:'ars-fixture-with-uploads'};
const result={backup:archive,sha256,restoreTestPassed:true,liveRestoreApproved:false,isolation:'separate-postgres-instance',liveVolumeMounted:false,publishedPort:false,uploadArchiveChecked:true,testedAt:'2026-12-09T10:01:00Z',counts:Object.fromEntries(['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'].map(k=>[k,0]))};
const input={receipt,archive,sha256,identity,afterIdentity:identity,result};
test('verified rollback candidate is never treated as final quiesced evidence',()=>{
 const r=rollbackCandidateEvidence(input);
 assert.equal(r.quiesced,false);assert.equal(r.finalRollbackBackupVerified,false);assert.equal(r.operationalRecoveryAuthorized,false);
 assert.equal(r.isolatedRestorePassed,true);
});
test('reject mismatched destination and incomplete restore evidence',()=>{
 assert.equal(sameRollbackDatabase(identity,{...identity,database_oid:'99'}),false);
 assert.throws(()=>rollbackCandidateEvidence({...input,afterIdentity:{...identity,database_oid:'99'}}));
 for(const patch of [{uploadArchiveChecked:false},{publishedPort:true},{liveRestoreApproved:true},{sha256:'c'.repeat(64)}])assert.throws(()=>rollbackCandidateEvidence({...input,result:{...result,...patch}}));
 assert.throws(()=>rollbackCandidateEvidence({...input,archive:archive.replace('with-uploads','database-only')}));
});
