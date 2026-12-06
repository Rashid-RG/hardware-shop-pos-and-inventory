import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rename,rm,realpath,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fingerprintRecoveryUploads,compareRecoveryUploads} from '../scripts/uninstall-table-fingerprints.mjs';
test('upload inventory observes file bytes, names and empty directories without writing',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-upload-')));
 try{
  const empty=await fingerprintRecoveryUploads(root);
  assert.equal(empty.fileCount,0);
  await mkdir(join(root,'empty'));
  const dir=await fingerprintRecoveryUploads(root);
  assert.equal(compareRecoveryUploads(empty,dir),'different');
  await writeFile(join(root,'photo.png'),'first');
  const first=await fingerprintRecoveryUploads(root);
  assert.equal(compareRecoveryUploads(first,await fingerprintRecoveryUploads(root)),'matched');
  await writeFile(join(root,'photo.png'),'other');
  assert.equal(compareRecoveryUploads(first,await fingerprintRecoveryUploads(root)),'different');
  await writeFile(join(root,'photo.png'),'first');
  await rename(join(root,'photo.png'),join(root,'other.png'));
  assert.equal(compareRecoveryUploads(first,await fingerprintRecoveryUploads(root)),'different');
  assert.equal(compareRecoveryUploads(undefined,first),'baseline-unavailable');
  await link(join(root,'other.png'),join(root,'hardlink.png'));
  await assert.rejects(fingerprintRecoveryUploads(root),/Unsupported upload entry/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(fingerprintRecoveryUploads(root,{signal:controller.signal}),/interrupted/);
 }finally{await rm(root,{recursive:true,force:true});}
});
