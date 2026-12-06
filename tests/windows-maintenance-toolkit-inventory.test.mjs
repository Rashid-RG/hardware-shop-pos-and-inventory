import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath,link,symlink} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {createToolkitInventory,verifySignedToolkitInventory} from '../scripts/windows-maintenance-toolkit-inventory.mjs';
const identity={version:'1.0.9',commit:'a'.repeat(40),sourceArchiveDigest:'b'.repeat(64)};
const keys=generateKeyPairSync('rsa',{modulusLength:2048});
const publicKey=keys.publicKey.export({type:'spki',format:'pem'});
const key=Buffer.from(publicKey),expectedKeyDigest=createHash('sha256').update(key).digest('hex');
const files=['package-lock.json','scripts/windows-maintenance-center.ps1','scripts/installed-coordinator-entry.mjs','scripts/windows-installed-native-host.mjs','scripts/windows-installed-update-native.ps1','scripts/show-windows-installed-update.ps1','scripts/windows-repair-runtime-binding.mjs','scripts/start-local.ps1','installer-runtime/maintenance-supervisor.exe','installer-runtime/desktop-host/ARS-Distributors.exe','installer-runtime/desktop-host/Microsoft.Web.WebView2.Core.dll','installer-runtime/desktop-host/Microsoft.Web.WebView2.WinForms.dll','installer-runtime/desktop-host/WebView2Loader.dll','node_modules/pg/package.json','node_modules/dotenv/package.json','node_modules/pg/lib/index.js','dist/server.cjs','dist/index.html'];
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-signed-toolkit-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 for(const name of files){
  const path=join(root,name);await mkdir(dirname(path),{recursive:true});await writeFile(path,'synthetic never executed');
 }
 await writeFile(join(root,'package.json'),JSON.stringify({version:identity.version}));
 const manifest=await createToolkitInventory(root,identity);
 const options={manifest,signature:sign('sha256',manifest,keys.privateKey),publicKey:key,expectedKeyDigest,identity};
 return {root,options};
}
test('complete signed toolkit inventory includes dependencies and native binaries but grants no permission',async t=>{
 const f=await fixture(t),r=await verifySignedToolkitInventory(f.root,f.options);
 assert.equal(r.signatureVerified,true);assert.equal(r.completeInventoryMatched,true);
 for(const k of ['executionAllowed','migrationAllowed','activationAllowed','startupAllowed'])assert.equal(r[k],false);
 assert.ok(JSON.parse(f.options.manifest).entries.some(e=>e.path==='node_modules/pg/lib/index.js'));
});
test('modified dependency or native executable cannot be accepted by regenerating local manifest',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.root,'node_modules/pg/lib/index.js'),'changed');
 await assert.rejects(()=>verifySignedToolkitInventory(f.root,f.options),/inventory differs/);
 const modified=await createToolkitInventory(f.root,identity);
 await assert.rejects(()=>verifySignedToolkitInventory(f.root,{...f.options,manifest:modified}),/signature invalid/);
});
test('extra file, missing native executable, wrong key and wrong release are rejected',async t=>{
 const f=await fixture(t);
 await assert.rejects(()=>verifySignedToolkitInventory(f.root,{...f.options,expectedKeyDigest:'0'.repeat(64)}),/Pinned/);
 await assert.rejects(()=>verifySignedToolkitInventory(f.root,{...f.options,identity:{...identity,commit:'c'.repeat(40)}}),/binding mismatch/);
 await writeFile(join(f.root,'extra.cjs'),'extra');
 await assert.rejects(()=>verifySignedToolkitInventory(f.root,f.options),/inventory differs/);
 await rm(join(f.root,'extra.cjs'));await rm(join(f.root,'installer-runtime/maintenance-supervisor.exe'));
 await assert.rejects(()=>verifySignedToolkitInventory(f.root,f.options),/inventory missing/);
});
test('hard-linked payloads and runtime credential files are not valid inventory',async t=>{
 const f=await fixture(t);
 await link(join(f.root,'dist/server.cjs'),join(f.root,'alias.cjs'));
 await assert.rejects(()=>createToolkitInventory(f.root,identity),/type or link/);
 await rm(join(f.root,'alias.cjs'));
 await writeFile(join(f.root,'.env.local'),'synthetic');
 await assert.rejects(()=>createToolkitInventory(f.root,identity),/runtime-specific/);
});
test('directory links never enter the signed inventory',{skip:process.platform==='win32'},async t=>{
 const f=await fixture(t);
 await symlink(join(f.root,'dist'),join(f.root,'alias'),'dir');
 await assert.rejects(()=>createToolkitInventory(f.root,identity),/Invalid toolkit/);
});
