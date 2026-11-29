import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {mkdtemp,realpath,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildOfflineManifest} from '../scripts/smart-offline-bundle.mjs';
import {prepareOfflinePostgres} from '../scripts/prepare-offline-postgres.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const pem=publicKey.export({type:'spki',format:'pem'});
const expectedFingerprint=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
const id='sha256:'+'a'.repeat(64);
async function fixture(t,{existing=false,wrong=false,endpoint='unix:///var/run/docker.sock',platform=process.platform,legacyTag=false}={}){
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ars-offline-pg-')));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const archive=Buffer.from('test archive only');
 await writeFile(join(directory,'postgres-16-alpine.tar'),archive);
 await writeFile(join(directory,'postgres-image.json'),JSON.stringify({version:1,tag:platform==='win32'&&!legacyTag?'rs-nextward/ars-postgres:16-'+id.slice(7):'postgres:16-alpine',platform:'linux/amd64',manifestDigest:'sha256:'+'b'.repeat(64),imageId:id,name:'postgres-16-alpine.tar',size:archive.length,sha256:createHash('sha256').update(archive).digest('hex')}));
 await buildOfflineManifest({directory,platform,arch:process.arch,entries:['postgres-16-alpine.tar','postgres-image.json'].map(name=>({name,kind:'postgres-image'}))});
 await writeFile(join(directory,'offline-bundle.sig'),sign('sha256',await readFile(join(directory,'offline-bundle.json')),privateKey));
 const calls=[];
 const run=args=>{
  calls.push(args);
  if(args[0]==='context')return endpoint;
  if(args[0]==='info')return 'linux';
  if(args[1]==='ls')return existing?id:'';
  if(args[1]==='load')return 'Loaded';
  if(args[1]==='inspect')return JSON.stringify([{Id:wrong?'sha256:'+'c'.repeat(64):id,Os:'linux',Architecture:'amd64'}]);
  throw Error('Unexpected Docker operation: '+args.join(' '));
 };
 return {directory,publicKey:pem,expectedFingerprint,run,calls,platform};
}
test('signed image load and identity verification',async t=>{
 const f=await fixture(t);
 assert.equal(await prepareOfflinePostgres(f),'loaded');
 assert.equal(f.calls.filter(a=>a[1]==='load').length,1);
});
test('reuse matching existing image without load',async t=>{
 const f=await fixture(t,{existing:true});
 assert.equal(await prepareOfflinePostgres(f),'existing');
 assert.ok(!f.calls.some(a=>a[1]==='load'));
});
test('reject different existing image without load',async t=>{
 const f=await fixture(t,{existing:true,wrong:true});
 await assert.rejects(prepareOfflinePostgres(f),/identity mismatch/);
 assert.ok(!f.calls.some(a=>a[1]==='load'));
});
test('reject remote Docker endpoint',async t=>{
 const f=await fixture(t,{endpoint:'ssh://example.invalid'});
 await assert.rejects(prepareOfflinePostgres(f),/Local Docker endpoint/);
 assert.equal(f.calls.length,1);
});
test('reject tampered archive before Docker interaction',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.directory,'postgres-16-alpine.tar'),'bad');
 await assert.rejects(prepareOfflinePostgres(f),/size mismatch/);
 assert.equal(f.calls.length,0);
});
test('default production fingerprint rejects fixture key',async t=>{
 const f=await fixture(t);
 await assert.rejects(prepareOfflinePostgres({...f,expectedFingerprint:undefined}),/Untrusted/);
 assert.equal(f.calls.length,0);
});

test('Windows queries only dedicated image even when shared postgres tag exists',async t=>{
 const f=await fixture(t,{platform:'win32'});
 const original=f.run;
 const shared='postgres:16-alpine';
 const dedicated='rs-nextward/ars-postgres:16-'+id.slice(7);
 f.run=args=>{
  assert.ok(!args.includes(shared),'shared image must not be queried or changed');
  if(args[0]==='image'&&(args[1]==='ls'||args[1]==='inspect'))assert.equal(args.at(-1),dedicated);
  return original(args);
 };
 assert.equal(await prepareOfflinePostgres(f),'loaded');
 assert.equal(f.calls.filter(a=>a[1]==='load').length,1);
});
test('Windows rejects old shared-tag signed archive before Docker interaction',async t=>{
 const f=await fixture(t,{platform:'win32',legacyTag:true});
 await assert.rejects(prepareOfflinePostgres(f),/tag does not match/);
 assert.equal(f.calls.length,0);
});
test('Linux keeps shared tag behavior',async t=>{
 const f=await fixture(t,{platform:'linux',existing:true});
 assert.equal(await prepareOfflinePostgres(f),'existing');
 assert.ok(f.calls.some(a=>a[1]==='inspect'&&a.at(-1)==='postgres:16-alpine'));
});
