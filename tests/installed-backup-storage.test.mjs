import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backupCapacity,previewRetention,inspectInstalledBackupStorage} from '../scripts/installed-backup-storage.mjs';
const GiB=1024**3,now=Date.parse('2026-12-08T12:00:00Z');
test('capacity keeps room for OS and estimated new archive',()=>{
 assert.equal(backupCapacity({availableBytes:3*GiB,totalBytes:100*GiB,largestSetBytes:GiB}).allowed,false);
 assert.equal(backupCapacity({availableBytes:8*GiB,totalBytes:100*GiB,largestSetBytes:GiB}).allowed,true);
 assert.equal(backupCapacity({availableBytes:NaN,totalBytes:100*GiB,largestSetBytes:GiB}).allowed,false);
});
test('retention preview protects latest seven and incomplete or unverified copies',()=>{
 const sets=Array.from({length:14},(_,i)=>({name:'set'+i,bytes:100,complete:true,cloudRecorded:true,capturedAt:now-i*1800000}));
 sets.push({name:'unknown',bytes:100,complete:false,cloudRecorded:true,capturedAt:now-1000*86400000},{name:'local-only',bytes:100,complete:true,cloudRecorded:false,capturedAt:now-1000*86400000});
 const p=previewRetention(sets,now);
 assert.equal(p.reviewCount,7);assert.equal(p.protectedCount,9);assert.equal(p.reviewBytes,700);
});
test('an older daily recovery point survives outside the latest seven at midnight',()=>{
 const sets=Array.from({length:14},(_,i)=>({name:'set'+i,bytes:i===13?999:100,complete:true,cloudRecorded:true,capturedAt:now-i*3600000}));
 sets.push({name:'incomplete',bytes:2000,complete:false,cloudRecorded:true,capturedAt:now-1000*86400000},{name:'local-only',bytes:3000,complete:true,cloudRecorded:false,capturedAt:now-1000*86400000});
 // Sets 0..6 are the latest seven. Set 13 is the only prior UTC day.
 // Distinct sizes ensure that neither this daily point nor the protected
 // incomplete/local-only sets can accidentally count toward review bytes.
 assert.deepEqual(previewRetention(sets,now),{reviewCount:6,reviewBytes:600,protectedCount:10});
});
test('inventory counts complete companion bytes and preserves incomplete or locked sets',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ars-storage-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const name='ars-hardware_pos_ars-20261207-100000-000-'+ 'a'.repeat(32)+'-database-only.dump';
 await writeFile(join(root,name),'dump');await writeFile(join(root,name+'.sha256'),'hash');
 const old='ars-hardware_pos_ars-20261107-100000-000-'+ 'b'.repeat(32)+'-with-uploads.dump';
 await writeFile(join(root,old),'partial');
 await mkdir(join(root,'drive-history'));
 await writeFile(join(root,'.ars-drive-backup.lock'),'lock');
 const result=await inspectInstalledBackupStorage(root,now);
 assert.equal(result.archiveCount,2);assert.equal(result.incompleteCount,1);assert.equal(result.totalSetBytes,15);
 assert.equal(result.retention.held,true);assert.equal(result.retention.reviewCount,0);
});
