import test from 'node:test';
import assert from 'node:assert/strict';
import {compareRestoredTables,compareIncidentBackup} from '../scripts/writer-loss-full-compare.mjs';
const tables={products:{rows:4,sha256:'a'.repeat(64)},sales_transactions:{rows:1,sha256:'b'.repeat(64)}};
const backup={archive:'ars-example-with-uploads.dump',archiveSha256:'c'.repeat(64)};
const report={backup:backup.archive,sha256:backup.archiveSha256,restoreTestPassed:true,liveRestoreApproved:false,isolation:'separate-postgres-instance',liveVolumeMounted:false,publishedPort:false,uploadArchiveChecked:true};
test('all public rows must match and backup test never authorizes restart',()=>{
 const result=compareRestoredTables(tables,tables,report,backup);
 assert.equal(result.tableCount,2);assert.equal(result.recoveryAllowed,false);
 assert.throws(()=>compareRestoredTables(tables,{...tables,products:{rows:4,sha256:'d'.repeat(64)}},report,backup),/fingerprint differs/);
 assert.throws(()=>compareRestoredTables(tables,{products:tables.products},report,backup),/table set differs/);
 for(const change of [{liveVolumeMounted:true},{uploadArchiveChecked:false},{publishedPort:true},{sha256:'e'.repeat(64)}])assert.throws(()=>compareRestoredTables(tables,tables,{...report,...change},backup));
});
test('wrong confirmation rejects before database connection',async()=>{await assert.rejects(compareIncidentBackup('/missing',{},'START POS'),/Explicit/);});
