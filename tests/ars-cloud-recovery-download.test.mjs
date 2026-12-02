import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {recoveryMembers,parseEncryptedSets,firstCloudBackupVerified,verifiedDownloadedRecovery,listDownloadedRecoveryCopies} from '../scripts/cloud-recovery-download.mjs';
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

test('retained copies are selected by strict identifier and reverified before restore',async()=>{
 const d=await mkdtemp(join(tmpdir(),'ars-recovery-copy-'));
 const {createHash}=await import('node:crypto');
 try{
  const stem='ars-test-database-only',id='12345678-1234-4123-8123-123456789abc',folder=join(d,'downloaded-recovery',stem+'-'+id);
  await mkdir(folder,{recursive:true});
  const data='fixture',sum=createHash('sha256').update(data).digest('hex'),name=stem+'.dump';
  await writeFile(join(folder,name),data);await writeFile(join(folder,name+'.sha256'),sum);
  const receipt={schema:1,stem,id,verifiedAt:'2020-01-01T00:00:00Z',bytes:data.length+sum.length,checksums:{[name+'.sha256']:sum}};
  await writeFile(join(folder,'recovery-receipt.json'),JSON.stringify(receipt));
  assert.equal((await listDownloadedRecoveryCopies(d)).length,1);
  assert.equal((await verifiedDownloadedRecovery(d,stem,id)).archive,join(folder,name));
  await assert.rejects(verifiedDownloadedRecovery(d,stem,'../unsafe'),/identifier/);
  await writeFile(join(folder,name),'changed');
  await assert.rejects(verifiedDownloadedRecovery(d,stem,id),/size changed|Checksum mismatch/);
 }finally{await rm(d,{recursive:true,force:true});}
});
