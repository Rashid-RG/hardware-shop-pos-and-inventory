// Disposable signed fixture only: actual Windows PowerShell/npm preparation,
// real publisher re-review, no POS process, business database or production key.
import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {promisify} from 'node:util';
import {execFile,execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {createDesktopDownload,inspectPreparedWindowsBuild} from '../scripts/desktop-update-download.mjs';
import {createAutomaticDesktopUpdate} from '../scripts/automatic-desktop-update.mjs';
const run=promisify(execFile);

assert.equal(process.platform,'win32');
const project=await realpath(process.cwd());
const root=await realpath(await mkdtemp(join(tmpdir(),'ars-managed-build-fixture-')));
const original=process.env.LOCALAPPDATA;
const version='99.0.0';
const state=join(root,'RS Nextward','ARS Distributor');
const source=join(root,'publisher-source');
let server;
const originalCA=process.env.NODE_EXTRA_CA_CERTS;
const currentVersion=JSON.parse(await readFile(join(project,'package.json'),'utf8')).version;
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
 // The Windows downloader forks a separate process. Give both the offer
 // check and the worker the same disposable loopback HTTPS feed.
 const cert=join(root,'loopback.pem'),key=join(root,'loopback.key');
 const openssl=join(process.env.ProgramFiles,'Git','usr','bin','openssl.exe');
 execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
  '-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],
  {cwd:root,stdio:'pipe',windowsHide:true,timeout:30000});
 const signature=sign('sha256',manifest,privateKey);
 const assets={'manifest.json':manifest,'manifest.sig':signature,'release.zip':bytes};
 let badSignature=true;
 const requests=[];
 server=createServer({cert:await readFile(cert),key:await readFile(key)},(req,res)=>{
  const name=req.url?.match(/^\/windows\/(manifest\.json|manifest\.sig|release\.zip)$/)?.[1];
  if(req.method!=='GET'||!name){res.writeHead(404);res.end();return;}
  requests.push(name);
  const body=name==='manifest.sig'&&badSignature?Buffer.alloc(signature.length):assets[name];
  res.writeHead(200,{'Content-Length':body.length});
  res.end(body);
 });
 await rm(key);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const feed='https://127.0.0.1:'+server.address().port+'/windows/';
 process.env.NODE_EXTRA_CA_CERTS=cert;
 const trust=join(state,'release-signing-public.pem');
 await put(join(state,'release-feed-url.txt'),feed);
 const check=async()=>{
  const {stdout}=await run(process.execPath,[join(project,'scripts','download-signed-update.mjs'),feed,'windows',currentVersion,trust],{timeout:30000});
  return JSON.parse(stdout);
 };
 await assert.rejects(check,/signature is invalid/);
 assert.ok(!requests.includes('release.zip'));
 badSignature=false;
 const offer=await check();
 assert.deepEqual(offer,{available:true,version});
 const job=createDesktopDownload({state,project,platform:'windows',currentVersion});
 // The monitor converts the verified offer into its public status shape.
 const status={state:'available',version:offer.version};
 const automatic=createAutomaticDesktopUpdate({download:job,allowed:()=>true});
 try{
  assert.equal(automatic.observe(status),true);
  assert.equal(automatic.readyVersion(status),null);
  await job.waitForIdle();
  assert.equal(job.status().phase,'build-staged',JSON.stringify(job.status()));
  assert.equal(automatic.readyVersion(status),version);
  assert.equal(automatic.observe(status),false);
  assert.equal(requests.filter(name=>name==='release.zip').length,1);
 }finally{await job.stop();}
 // Neither background preparation nor a ready offer may authorize,
 // select, stop, or start an installed application.
 for(const dir of ['desktop-control','runtime','installed-update-recovery']){
  await assert.rejects(readFile(join(state,dir)),{code:'ENOENT'});
 }
 assert.equal(await readFile(join(target,'dist','index.html'),'utf8'),'fixture');
 await assert.rejects(readFile(join(target,'node_modules','build-only-marker')), {code:'ENOENT'});
 const retained=await inspectPreparedWindowsBuild({state,project,version});
 assert.equal(retained.phase,'build-staged');
 assert.equal(retained.activationAllowed,undefined);
 await writeFile(join(target,'dist','index.html'),'tampered');
 await assert.rejects(()=>inspectPreparedWindowsBuild({state,project,version}),/Retained prepared release requires review/);
 console.log('Automatic signed Windows preparation: invalid signature rejection, real download verification and staging, isolated npm build, ready offer, no activation and retained tamper rejection passed.');
}finally{
 if(originalCA===undefined)delete process.env.NODE_EXTRA_CA_CERTS;else process.env.NODE_EXTRA_CA_CERTS=originalCA;
 if(server?.listening)await new Promise(resolve=>server.close(resolve));
 if(original===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=original;
 await rm(root,{recursive:true,force:true});
}
