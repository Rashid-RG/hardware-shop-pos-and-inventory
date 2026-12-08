import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cloudRecoveryDrillSummary} from '../scripts/cloud-recovery-isolated-test.mjs';
const sha='a'.repeat(64),copy={archive:'ars-fixture-with-uploads.dump',includesUploads:true};
const result={restoreTestPassed:true,liveRestoreApproved:false,isolation:'separate-postgres-instance',liveVolumeMounted:false,publishedPort:false,sha256:sha,backup:copy.archive,uploadArchiveChecked:true,testedAt:'2026-12-09T10:00:00Z',counts:Object.fromEntries(['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'].map(k=>[k,1]))};
test('only matching isolated drill evidence can report success, never authorize cutover',()=>{
 const summary=cloudRecoveryDrillSummary(result,copy,sha);
 assert.equal(summary.operationalRecoveryAuthorized,false);
 assert.equal(summary.counts.sales,'1');
 assert.equal(summary.recordCounts.supplier_payments,'1');
 for(const patch of [{publishedPort:true},{liveVolumeMounted:true},{liveRestoreApproved:true},{uploadArchiveChecked:false},{sha256:'b'.repeat(64)},{counts:{products:1}}])assert.throws(()=>cloudRecoveryDrillSummary({...result,...patch},copy,sha));
});
test('downloaded cloud SQL is routed to networkless restore rather than live cluster test',()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8').split("app.post('/api/backup/recovery-test'")[1].split("app.get('/api/backup/drive-health'")[0];
 assert.match(server,/return res\.json\(await testDownloadedCloudRecovery/);
 assert.ok(server.indexOf('return res.json(await testDownloadedCloudRecovery')<server.indexOf('restore-local-postgres-test.ps1'));
 const worker=readFileSync(new URL('../scripts/writer-loss-windows-restore.mjs',import.meta.url),'utf8');
 assert.match(worker,/'--network','none'/);
 assert.match(worker,/await docker\(\['rm','-f','-v',id\]/);
});
