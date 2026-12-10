import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {captureSharedSnapshot,sourceSnapshotManifest} from '../scripts/windows-backup-source-snapshot.mjs';
import {managedArchiveCaptureTime} from '../scripts/installed-cloud-backup-policy.mjs';
import {recoveryMembers} from '../scripts/cloud-recovery-download.mjs';
import {restoredSourceEvidence} from '../scripts/cloud-recovery-source-verification.mjs';
const hash='a'.repeat(64),archive='ars-hardware_pos_ars-20261209-100000-000-'+ 'b'.repeat(32)+'-v2-with-uploads.dump';
const names=['products','customers','sales_transactions','sales_transaction_items','purchase_orders','purchase_order_items','supplier_payments','customer_credit_payments'];
const tables=Object.fromEntries(names.map(k=>[k,{rows:1,sha256:hash}]));
const client=events=>({async query(sql){events.push(sql);return {rows:sql.includes('pg_export_snapshot')?[{snapshot:'00000003-0000000A-1'}]:[]};}});
test('dump and original fingerprints share one open read-only snapshot',async()=>{
 const events=[],c=client(events);
 const result=await captureSharedSnapshot(c,async snapshot=>{assert.equal(snapshot,'00000003-0000000A-1');events.push('dump');return hash;},async actual=>{assert.equal(actual,c);events.push('fingerprints');return tables;});
 assert.deepEqual(events,['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','SELECT pg_export_snapshot() AS snapshot','dump','fingerprints','COMMIT']);
 assert.deepEqual(result,{digest:hash,tables});
});
test('snapshot errors roll back and never publish a manifest',async()=>{
 const events=[];
 await assert.rejects(captureSharedSnapshot(client(events),async()=>{throw Error('dump failed');},async()=>assert.fail('fingerprint ran')));
 assert.equal(events.at(-1),'ROLLBACK');
 const later=[];
 await assert.rejects(captureSharedSnapshot(client(later),async()=>hash,async()=>{throw Error('fingerprint failed');}));
 assert.equal(later.at(-1),'ROLLBACK');
});
test('new Windows backup format works with cloud members, freshness and source comparison',()=>{
 const manifest=sourceSnapshotManifest(archive,hash,tables);
 assert.equal(managedArchiveCaptureTime(archive),Date.parse('2026-12-09T10:00:00Z'));
 assert.ok(recoveryMembers(archive.slice(0,-5)).includes(archive.slice(0,-5)+'.manifest.json'));
 const result={backup:archive,sha256:hash,counts:Object.fromEntries(names.map(k=>[k,1])),tableFingerprints:tables,portableCatalog:{schema:2,profile:'restore-portable-v1',catalogDigest:hash,sequenceDigest:hash,catalogCount:20,sequenceCount:1}};
 assert.equal(restoredSourceEvidence(result,manifest).sourceComparison,'all-public-tables-matched');
 assert.throws(()=>sourceSnapshotManifest(archive,hash,{products:tables.products}));
 assert.throws(()=>sourceSnapshotManifest(archive.replace('-v2-','-'),hash,tables));
 assert.throws(()=>sourceSnapshotManifest(archive,'bad',tables));
});
test('PowerShell publishes manifest companions before selectable dump and preserves protected format',async()=>{
 const script=await readFile(new URL('../scripts/backup-local-postgres.ps1',import.meta.url),'utf8');
 assert.match(script,/\$sourceSnapshot= -not \$clusterBound/);
 assert.ok(script.indexOf('Move-Item -LiteralPath $manifestTemp -Destination $manifest')<script.indexOf('Move-Item -LiteralPath $tempFile -Destination $backupFile'));
 assert.match(script,/\$base\.manifest\.json\.sha256/);
});

test('ordinary snapshot and explicitly protected backups recheck the same captured cluster identity',async()=>{
 const script=await readFile(new URL('../scripts/backup-local-postgres.ps1',import.meta.url),'utf8');
 assert.match(script,/if \(\$sourceSnapshot\) \{[\s\S]*?\$originalCluster=Get-ArsDockerClusterIdentity \$Database/);
 assert.match(script,/if \(\$clusterBound\) \{\s*\$originalCluster=Confirm-ArsProtectedDockerCluster \$Database \$ExpectedSystemIdentifier \$ExpectedDatabaseOid/);
 const check=script.slice(script.indexOf('function Assert-ProtectedBackupCluster'),script.indexOf('& docker inspect $Container'));
 assert.match(check,/if \(\$clusterBound -or \$sourceSnapshot\)/);
 assert.match(check,/Confirm-ArsProtectedDockerCluster \$originalCluster\.database \$originalCluster\.systemIdentifier \$originalCluster\.databaseOid/);
 assert.doesNotMatch(check,/\$ExpectedSystemIdentifier|\$ExpectedDatabaseOid/);
 assert.match(check,/\$current\.containerId -cne \$originalCluster\.containerId/);
});
