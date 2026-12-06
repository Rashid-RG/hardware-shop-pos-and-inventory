import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {fingerprintArchivedUploads,fingerprintRecoveryUploads,compareRecoveryUploads} from '../scripts/uninstall-table-fingerprints.mjs';
const digest=createHash('sha256').update('image').digest('hex');
const file={name:'uploads/nested/image.png',kind:'file',size:'5',digest};
test('archive inventory matches a real live tree including empty folders',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-archive-')));
 try{
  await mkdir(join(root,'nested'));await mkdir(join(root,'empty'));
  await writeFile(join(root,'nested','image.png'),'image');
  const entries=[file,{name:'uploads/empty/',kind:'directory'}];
  const observed=await fingerprintRecoveryUploads(root);
  assert.equal(compareRecoveryUploads(observed,fingerprintArchivedUploads(entries)),'matched');
  assert.equal(compareRecoveryUploads(observed,fingerprintArchivedUploads([...entries].reverse())),'matched');
  assert.equal(compareRecoveryUploads(observed,fingerprintArchivedUploads([{...file,digest:'a'.repeat(64)},entries[1]])),'different');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('archive inventory rejects unsafe and ambiguous entries',()=>{
 for(const name of ['uploads/../bad','/uploads/bad','uploads/CON.txt','uploads/a:stream','other/file','uploads/a.'])assert.throws(()=>fingerprintArchivedUploads([{...file,name}]),/Unsafe archive/);
 assert.throws(()=>fingerprintArchivedUploads([file,file]),/Duplicate/);
 assert.throws(()=>fingerprintArchivedUploads([file,{...file,name:'uploads/NESTED/other.png'}]),/Ambiguous/);
 assert.throws(()=>fingerprintArchivedUploads([file,{...file,name:'uploads/nested'}]),/Conflicting/);
});
