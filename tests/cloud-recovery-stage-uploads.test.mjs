import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {requireMatchingStagedUploads} from '../scripts/cloud-recovery-stage-uploads.mjs';
import {fingerprintRecoveryUploads,fingerprintArchivedUploads} from '../scripts/uninstall-table-fingerprints.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const digest='a'.repeat(64);
const entries=[{name:'uploads/',kind:'directory'},{name:'uploads/images/',kind:'directory'},{name:'uploads/images/item.txt',kind:'file',size:'3',digest:hash('abc')}];
const report={schema:1,archiveDigest:digest,entries};
test('staged cloud uploads match exact archive inventory without permitting activation',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'ars-stage-upload-test-'));
 try{
  await mkdir(join(folder,'images'));
  await writeFile(join(folder,'images','item.txt'),'abc');
  const result=requireMatchingStagedUploads(report,digest,await fingerprintRecoveryUploads(folder));
  assert.equal(result.stagedFilesMatched,true);
  assert.equal(result.operationalUploadsChanged,false);
  assert.equal(result.operationalRecoveryAuthorized,false);
  await writeFile(join(folder,'images','item.txt'),'xyz');
  const changed=await fingerprintRecoveryUploads(folder);
  assert.throws(()=>requireMatchingStagedUploads(report,digest,changed));
 }finally{await rm(folder,{recursive:true,force:true});}
});
test('reject traversal, case collisions, device names and changed archive digest',()=>{
 const actual=fingerprintArchivedUploads(entries);
 for(const name of ['uploads/../escape.txt','uploads/CON.txt','uploads/Images/other.txt','uploads/images/item.txt']){
  const unsafe={...report,entries:[...entries,{name,kind:'file',size:'3',digest:hash('abc')}]};
  assert.throws(()=>requireMatchingStagedUploads(unsafe,digest,actual));
 }
 assert.throws(()=>requireMatchingStagedUploads(report,'b'.repeat(64),actual));
 assert.throws(()=>requireMatchingStagedUploads({...report,entries:[]},digest,actual));
});
test('native staging only creates new files in managed recovery folder',async()=>{
 const script=await readFile(new URL('../scripts/stage-windows-cloud-uploads.ps1',import.meta.url),'utf8');
 assert.match(script,/candidate-uploads/);
 assert.match(script,/FileMode\]::CreateNew/);
 assert.match(script,/Assert-ArsAdapterPlainPath/);
 assert.doesNotMatch(script,/Remove-Item|ExtractToDirectory|FileMode\]::Create[,\]]/);
});
