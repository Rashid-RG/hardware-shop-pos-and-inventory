import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {inspectSupportArtifact} from '../scripts/windows-coordinator-support-review.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const wrong=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey;
const payload='windows-compatibility-images.ps1';
async function fixture(t,overrides={}){
 const dir=await mkdtemp(join(tmpdir(),'ars-support-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const body=Buffer.from('throw "never execute fixture"');
 const manifest=Buffer.from(JSON.stringify({schema:1,kind:'windows-coordinator-executor-support',product:'ARS Distributor',platform:'windows',originalVersion:'1.0.12',sourceCommit:'a'.repeat(40),file:payload,sha256:createHash('sha256').update(body).digest('hex'),...overrides}));
 await Promise.all([writeFile(join(dir,payload),body),writeFile(join(dir,'manifest.json'),manifest),writeFile(join(dir,'manifest.sig'),sign('sha256',manifest,privateKey))]);
 return dir;
}
test('signed artifact review never grants authority or runs payload',async t=>{
 const result=await inspectSupportArtifact(await fixture(t),publicKey);
 assert.equal(result.signatureVerified,true);
 for(const flag of ['executionAllowed','migrationAllowed','activationAllowed'])assert.equal(result[flag],false);
});
test('wrong publisher key rejected',async t=>{await assert.rejects(inspectSupportArtifact(await fixture(t),wrong),/signature invalid/);});
test('modified payload rejected',async t=>{const dir=await fixture(t);await writeFile(join(dir,payload),'modified');await assert.rejects(inspectSupportArtifact(dir,publicKey),/digest mismatch/);});
test('modified manifest rejected',async t=>{const dir=await fixture(t);await writeFile(join(dir,'manifest.json'),'{}');await assert.rejects(inspectSupportArtifact(dir,publicKey),/signature invalid/);});
test('signed unsupported original version rejected',async t=>{await assert.rejects(inspectSupportArtifact(await fixture(t,{originalVersion:'1.0.11'}),publicKey),/scope/);});
test('signed unknown protocol or execution grant rejected',async t=>{await assert.rejects(inspectSupportArtifact(await fixture(t,{activationAllowed:true}),publicKey),/scope/);});
test('extra executable rejected',async t=>{const dir=await fixture(t);await writeFile(join(dir,'extra.ps1'),'exit');await assert.rejects(inspectSupportArtifact(dir,publicKey),/inventory/);});
test('missing asset rejected',async t=>{const dir=await fixture(t);await rm(join(dir,'manifest.sig'));await assert.rejects(inspectSupportArtifact(dir,publicKey),/inventory/);});
test('linked support directory rejected',async t=>{
 const dir=await fixture(t),link=dir+'-link';
 t.after(()=>rm(link,{force:true}));
 await symlink(dir,link,process.platform==='win32'?'junction':'dir');
 await assert.rejects(inspectSupportArtifact(link,publicKey),/Linked/);
});
