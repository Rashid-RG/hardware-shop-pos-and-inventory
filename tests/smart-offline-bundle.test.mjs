import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {mkdtemp,realpath,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildOfflineManifest,verifyOfflineBundle} from '../scripts/smart-offline-bundle.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const pem=publicKey.export({type:'spki',format:'pem'});
const expectedFingerprint=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
async function fixture(t){
 const directory=await realpath(await mkdtemp(join(tmpdir(),'ars-bundle-')));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const platform=process.platform,arch='x64';
 await writeFile(join(directory,'node.bin'),'fixture');
 const entries=[{name:'node.bin',kind:'node-runtime'}];
 await buildOfflineManifest({directory,platform,arch,entries});
 const manifest=join(directory,'offline-bundle.json');
 const signature=join(directory,'offline-bundle.sig');
 const resign=async()=>writeFile(signature,sign('sha256',await readFile(manifest),privateKey));
 await resign();
 return {directory,platform,arch,entries,manifest,signature,resign,options:{directory,platform,arch,publicKey:pem,expectedFingerprint}};
}
test('valid inventory and signature; production key pin remains enforced',async t=>{
 const f=await fixture(t);
 const files=await verifyOfflineBundle(f.options);
 assert.equal(files.length,1);
 assert.equal(files[0].size,7);
 await assert.rejects(verifyOfflineBundle({...f.options,expectedFingerprint:undefined}),/Untrusted/);
 await assert.rejects(buildOfflineManifest(f),error=>error.code==='EEXIST');
});
test('reject altered package even with unchanged size',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.directory,'node.bin'),'changed');
 await assert.rejects(verifyOfflineBundle(f.options),/checksum mismatch/);
});
test('reject altered manifest and wrong target',async t=>{
 const f=await fixture(t);
 await assert.rejects(verifyOfflineBundle({...f.options,arch:'arm64'}),/Unsupported/);
 await writeFile(f.manifest,Buffer.concat([await readFile(f.manifest),Buffer.from(' ')]));
 await assert.rejects(verifyOfflineBundle(f.options),/signature mismatch/);
});
test('reject signed traversal and duplicate package entries',async t=>{
 const f=await fixture(t);
 const m=JSON.parse(await readFile(f.manifest,'utf8'));
 const original=m.files[0];
 m.files.push({...original});
 await writeFile(f.manifest,JSON.stringify(m));await f.resign();
 await assert.rejects(verifyOfflineBundle(f.options),/Invalid bundle package metadata/);
 m.files=[{...original,name:'../node.bin'}];
 await writeFile(f.manifest,JSON.stringify(m));await f.resign();
 await assert.rejects(verifyOfflineBundle(f.options),/Invalid bundle filename/);
});
