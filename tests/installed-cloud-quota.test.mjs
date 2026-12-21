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
 const src=readFileSync(new URL('../server.ts',import.meta.url),'utf8').split('async function freshCloudCapacity(){')[1].split('let lastCloudAttempt')[0];
 assert.match(src,/await inspectInstalledCloudQuota[\s\S]*?await freshCloudCapacity\(\);\s*if\(refusal\)return refusal;[\s\S]*?createVerifiedLocalBackup\(\)/);
 assert.match(src,/if\(previous\?\.phase==='upload-failed'\)\{\s*archive=previous.archive;await verifyManagedBackup\(archive\);\s*\}else\{/);
});

import {inspectInstalledCloudQuota} from '../scripts/installed-cloud-quota.mjs';
import {mkdtempSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('missing quota tool releases only its own lock and cannot override lost authorization',{skip:process.platform!=='linux'},async t=>{
 const root=mkdtempSync(join(tmpdir(),'ars-quota-test-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const lock=join(root,'.ars-drive-backup.lock');
 const original=process.env.PATH;
 try{
  process.env.PATH=root;
  assert.equal(await inspectInstalledCloudQuota(root,root,()=>true),null);
  assert.equal(existsSync(lock),false);
  let allowed=true;
  await assert.rejects(inspectInstalledCloudQuota(root,root,()=>{const ok=allowed;allowed=false;return ok;}),/unavailable/);
  assert.equal(existsSync(lock),false);
  writeFileSync(lock,'retained');
  await assert.rejects(inspectInstalledCloudQuota(root,root,()=>true),/interrupted/);
  assert.equal(readFileSync(lock,'utf8'),'retained');
 }finally{process.env.PATH=original;}
});

test('shutdown before quota check refuses new work without stranding a lock',async t=>{
 const root=mkdtempSync(join(tmpdir(),'ars-stop-quota-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 assert.equal(await inspectInstalledCloudQuota(root,root,()=>false,()=>true),null);
 const lock=join(root,'.ars-drive-backup.lock');
 assert.equal(existsSync(lock),false);
 writeFileSync(lock,'existing');
 await assert.rejects(inspectInstalledCloudQuota(root,root,()=>false,()=>true),/interrupted/);
 assert.equal(readFileSync(lock,'utf8'),'existing');
});
