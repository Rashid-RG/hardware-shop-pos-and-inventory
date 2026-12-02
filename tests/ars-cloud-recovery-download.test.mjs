import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {recoveryMembers,parseEncryptedSets,firstCloudBackupVerified} from '../scripts/cloud-recovery-download.mjs';
test('only managed backup sets are accepted and every companion is required',()=>{
 assert.deepEqual(recoveryMembers('ars-test-v2-2026-with-uploads'),['ars-test-v2-2026-with-uploads.dump','ars-test-v2-2026-with-uploads.dump.sha256','ars-test-v2-2026-with-uploads.manifest.json','ars-test-v2-2026-with-uploads.manifest.json.sha256','ars-test-v2-2026-with-uploads-uploads.zip','ars-test-v2-2026-with-uploads-uploads.zip.sha256']);
 assert.throws(()=>recoveryMembers('../ars-test-database-only'),/Invalid/);
 assert.deepEqual(parseEncryptedSets('ars-test-database-only/\n../bad\nars-test-database-only/\n'),['ars-test-database-only']);
});
test('schedule requires a verified upload status, not merely configured remotes',async()=>{
 const d=await mkdtemp(join(tmpdir(),'ars-first-cloud-'));
 try{
  assert.equal(await firstCloudBackupVerified(d),false);
  const p=join(d,'drive-status.json'),r={archive:'ars-test-database-only.dump',verifiedAt:'2020-01-01T00:00:00Z'};
  await writeFile(p,JSON.stringify({...r,phase:'upload-failed'}));assert.equal(await firstCloudBackupVerified(d),false);
  await writeFile(p,JSON.stringify({...r,phase:'verified'}));assert.equal(await firstCloudBackupVerified(d),true);
  await writeFile(p,JSON.stringify({...r,phase:'verified',archive:'../bad.dump'}));assert.equal(await firstCloudBackupVerified(d),false);
 }finally{await rm(d,{recursive:true,force:true});}
});
