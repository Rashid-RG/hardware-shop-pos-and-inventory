import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {mkdtemp,realpath,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buildOfflineManifest} from '../scripts/smart-offline-bundle.mjs';
import {verifyOfflineReleasePayload} from '../scripts/offline-release-payload.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const pem=publicKey.export({type:'spki',format:'pem'});
const expectedFingerprint=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
const hash=(data,algorithm='sha256',encoding='hex')=>createHash(algorithm).update(data).digest(encoding);
async function fixture(t,platform,tag=platform==='win32'?'rs-nextward/ars-postgres:16-'+'a'.repeat(64):'postgres:16-alpine'){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-release-payload-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const npm=join(root,'offline-npm'),pg=join(root,'offline-postgres');
 await mkdir(npm);await mkdir(pg);
 const bytes=Buffer.from('npm test fixture');
 const name=hash(bytes,'sha512')+'-package.tgz';
 const lock={lockfileVersion:3,packages:{'':{},'node_modules/test-package':{resolved:'https://registry.npmjs.org/test-package/-/test-package-1.0.0.tgz',integrity:'sha512-'+hash(bytes,'sha512','base64')}}};
 await writeFile(join(npm,name),bytes);
 const archive=Buffer.from('postgres test fixture');
 await writeFile(join(pg,'postgres-16-alpine.tar'),archive);
 await writeFile(join(pg,'postgres-image.json'),JSON.stringify({version:1,tag,platform:'linux/amd64',name:'postgres-16-alpine.tar',size:archive.length,sha256:hash(archive),imageId:'sha256:'+'a'.repeat(64),manifestDigest:'sha256:'+'b'.repeat(64)}));
 for(const [directory,entries] of [[npm,[{name,kind:'npm-tarball'}]],[pg,['postgres-16-alpine.tar','postgres-image.json'].map(name=>({name,kind:'postgres-image'}))]]){
  await buildOfflineManifest({directory,platform,arch:'x64',entries});
  await writeFile(join(directory,'offline-bundle.sig'),sign('sha256',await readFile(join(directory,'offline-bundle.json')),privateKey));
 }
 return {root,platform,publicKey:pem,lock,expectedFingerprint,npm,pg,name};
}
for(const platform of ['win32','linux']){
 test('complete signed release allowlist '+platform,async t=>{
  const f=await fixture(t,platform);
  const files=await verifyOfflineReleasePayload(f);
  assert.equal(files.length,7);
  for(const file of files)assert.equal(hash(await readFile(join(f.root,file.path))),file.sha256);
  await assert.rejects(verifyOfflineReleasePayload({...f,expectedFingerprint:undefined}),/Untrusted/);
  await assert.rejects(verifyOfflineReleasePayload({...f,platform:platform==='linux'?'win32':'linux'}),/Unsupported/);
 });
}
test('tampered PostgreSQL archive prevents combined release verification',async t=>{
 const f=await fixture(t,'linux');
 await writeFile(join(f.pg,'postgres-16-alpine.tar'),'corrupt');
 await assert.rejects(verifyOfflineReleasePayload(f),/mismatch/);
});
test('valid signature cannot authorize a different npm lockfile',async t=>{
 const f=await fixture(t,'linux');
 f.lock.packages['node_modules/test-package'].integrity='sha512-'+hash('different','sha512','base64');
 await assert.rejects(verifyOfflineReleasePayload(f),/Missing locked package/);
});

test('Windows rejects a signed legacy shared PostgreSQL image',async t=>{
 const f=await fixture(t,'win32','postgres:16-alpine');
 await assert.rejects(verifyOfflineReleasePayload(f),/image tag/);
});
test('Windows rejects a dedicated tag for a different image identity',async t=>{
 const f=await fixture(t,'win32','rs-nextward/ars-postgres:16-'+'c'.repeat(64));
 await assert.rejects(verifyOfflineReleasePayload(f),/image tag/);
});
test('Linux rejects a Windows dedicated image tag',async t=>{
 const f=await fixture(t,'linux','rs-nextward/ars-postgres:16-'+'a'.repeat(64));
 await assert.rejects(verifyOfflineReleasePayload(f),/image tag/);
});
