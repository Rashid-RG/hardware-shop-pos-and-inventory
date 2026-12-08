import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseDriveQuota,cloudBackupCapacity} from '../scripts/installed-cloud-quota.mjs';
const GiB=1024**3;
test('parse actual account quota without exposing unrelated fields',()=>{
 assert.deepEqual(parseDriveQuota(JSON.stringify({total:15*GiB,free:2*GiB,used:13*GiB,trashed:1})),{totalBytes:15*GiB,freeBytes:2*GiB});
 for(const q of [{total:15*GiB},{total:0,free:0},{total:1,free:2},{total:100,free:-1},{total:'100',free:10}])assert.throws(()=>parseDriveQuota(JSON.stringify(q)));
});
test('quota admission reserves capacity and fails closed on unknown limits',()=>{
 assert.equal(cloudBackupCapacity({totalBytes:15*GiB,freeBytes:2*GiB},GiB).allowed,true);
 assert.equal(cloudBackupCapacity({totalBytes:15*GiB,freeBytes:GiB},GiB).allowed,false);
 assert.equal(cloudBackupCapacity(null,GiB).allowed,false);
 assert.equal(cloudBackupCapacity({totalBytes:15*GiB,freeBytes:2*GiB},NaN).allowed,false);
});
test('fresh full backup checks quota but existing failed upload retains retry path',()=>{
 const src=readFileSync(new URL('../server.ts',import.meta.url),'utf8').split('async function installedCloudRun(){')[1].split('let lastCloudAttempt')[0];
 assert.ok(src.indexOf('inspectInstalledCloudQuota')<src.indexOf('createVerifiedLocalBackup()'));
 assert.match(src,/if\(previous\?\.phase==='upload-failed'\)\{\s*archive=previous.archive;await verifyManagedBackup\(archive\);\s*\}else\{/);
});
