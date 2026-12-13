// Disposable signed fixture only: actual Windows PowerShell/npm preparation,
// real publisher re-review, no POS process, business database or production key.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {inspectPreparedWindowsBuild} from '../scripts/desktop-update-download.mjs';

assert.equal(process.platform,'win32');
const project=await realpath(process.cwd());
const root=await realpath(await mkdtemp(join(tmpdir(),'ars-managed-build-fixture-')));
const original=process.env.LOCALAPPDATA;
const version='99.0.0';
const state=join(root,'RS Nextward','ARS Distributor');
const source=join(state,'staged-releases',version);
const target=join(state,'prepared-releases',version);
const put=async(path,value)=>{await mkdir(dirname(path),{recursive:true});await writeFile(path,value);};
try{
 process.env.LOCALAPPDATA=root;
 const name='ars-disposable-build-fixture';
 const pkg={name,version,private:true,arsWindowsPreparedRuntime:'production-v1',scripts:{build:'node build.cjs'}};
 await put(join(source,'package.json'),JSON.stringify(pkg));
 await put(join(source,'package-lock.json'),JSON.stringify({name,version,lockfileVersion:3,requires:true,packages:{'':{name,version}}}));
 await put(join(source,'server.ts'),'// disposable fixture\n');
 await put(join(source,'scripts','start-local.ps1'),'throw "Fixture cannot start a POS"\n');
 await put(join(source,'build.cjs'),[
  "const assert=require('node:assert/strict'),fs=require('node:fs');",
  "const u=process.env.NPM_CONFIG_USERCONFIG,g=process.env.NPM_CONFIG_GLOBALCONFIG;",
  "assert.ok(u&&g);assert.notEqual(u.toLowerCase(),g.toLowerCase());",
  "assert.equal(fs.readFileSync(u,'utf8'),'');assert.equal(fs.readFileSync(g,'utf8'),'');",
  "fs.mkdirSync('node_modules',{recursive:true});fs.writeFileSync('node_modules/build-only-marker','must not survive preparation');",
  "fs.mkdirSync('dist');fs.writeFileSync('dist/server.cjs','// synthetic server only');fs.writeFileSync('dist/index.html','fixture');"
 ].join('\n'));
 for(const name of ['maintenance-supervisor.exe','desktop-host/ARS-Distributors.exe','desktop-host/Microsoft.Web.WebView2.Core.dll','desktop-host/Microsoft.Web.WebView2.WinForms.dll','desktop-host/WebView2Loader.dll']){
  await put(join(source,'installer-runtime',name),'MZ disposable placeholder; never execute');
 }
 const archive=join(root,'fixture.zip');
 execFileSync('python',['-c','import pathlib,sys,zipfile\nroot=pathlib.Path(sys.argv[1])\nwith zipfile.ZipFile(sys.argv[2],"w") as z:\n for p in sorted(root.rglob("*")):\n  if p.is_file(): z.write(p,p.relative_to(root).as_posix())',source,archive],{stdio:'inherit'});
 const bytes=await readFile(archive);
 const manifest=Buffer.from(JSON.stringify({product:'ARS Distributor',platform:'windows',version,sha256:createHash('sha256').update(bytes).digest('hex')}));
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 await put(join(state,'release-signing-public.pem'),publicKey.export({type:'spki',format:'pem'}));
 await put(join(source,'.ars-release.zip'),bytes);
 await put(join(source,'.ars-release-manifest.json'),manifest);
 await put(join(source,'.ars-release-manifest.sig'),sign('sha256',manifest,privateKey));
 const output=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(project,'scripts','verify-windows-staged-release.ps1'),'-Version',version,'-PrepareBuild','-ApprovedManagedBuild'],{encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024});
 assert.match(output,/ARS_BUILD_PREPARED/);
 assert.equal(await readFile(join(target,'dist','index.html'),'utf8'),'fixture');
 await assert.rejects(readFile(join(target,'node_modules','build-only-marker')), {code:'ENOENT'});
 const retained=await inspectPreparedWindowsBuild({state,project,version});
 assert.equal(retained.phase,'build-staged');
 assert.equal(retained.activationAllowed,undefined);
 await writeFile(join(target,'dist','index.html'),'tampered');
 await assert.rejects(()=>inspectPreparedWindowsBuild({state,project,version}),/Retained prepared release requires review/);
 console.log('Actual signed Windows preparation: isolated npm config, locked dependency install, build, retained signature/fingerprint review and tamper rejection passed.');
}finally{
 if(original===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=original;
 await rm(root,{recursive:true,force:true});
}
