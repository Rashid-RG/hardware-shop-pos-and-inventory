import test from 'node:test';
import assert from 'node:assert/strict';
import {validArchiveName,validTestReport,testManagedBackup} from '../scripts/writer-loss-backup-test.mjs';
test('only managed archive basenames are accepted',()=>{
 assert.equal(validArchiveName('ars-hardware_pos_ars-test-with-uploads.dump'),true);
 for(const x of ['../ars-x-with-uploads.dump','C:\\ars-x-with-uploads.dump','ars-x.dump','ars-x-with-uploads.zip'])assert.equal(validArchiveName(x),false);
});
test('a successful test requires isolated restore and all core counts',()=>{
 const archive='ars-x-with-uploads.dump',hash='a'.repeat(64),report={backup:archive,sha256:hash,restoreTestPassed:true,liveRestoreApproved:false,isolation:'separate-postgres-instance',liveVolumeMounted:false,publishedPort:false,uploadArchiveChecked:true,counts:Object.fromEntries(['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'].map(k=>[k,0]))};
 assert.equal(validTestReport(report,archive,hash,true),true);
 for(const change of [{liveVolumeMounted:true},{publishedPort:true},{liveRestoreApproved:true},{uploadArchiveChecked:false},{counts:{}}])assert.equal(validTestReport({...report,...change},archive,hash,true),false);
});
test('invalid confirmation never enters backup test',async()=>{await assert.rejects(testManagedBackup('/unavailable','ars-x-with-uploads.dump','RESTORE LIVE'));});
