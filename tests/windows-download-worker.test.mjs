import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,readdir,realpath,rm} from 'node:fs/promises';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createDesktopDownload} from '../scripts/desktop-update-download.mjs';

async function fixture(t,worker){
 // Windows runners can expose TEMP through an 8.3 alias. Only the fixture
 // resolves its own fresh directory. The updater still rejects path aliases.
 const project=await realpath(await mkdtemp(join(tmpdir(),'ars-worker-')));
 t.after(()=>rm(project,{recursive:true,force:true}));
 await mkdir(join(project,'scripts'));
 await writeFile(join(project,'scripts','download-signed-update.mjs'),worker);
 const trust=join(project,'public.pem');
 let staged=0;
 const job=createDesktopDownload({project,state:project,currentVersion:'1.1.0',platform:'windows',
  configReader:async()=>({feed:'https://fixture.invalid/windows/',trust}),
  stage:async()=>{staged++;return {phase:'source-staged'};},
  build:async()=>({phase:'build-staged'})});
 t.after(()=>job.stop());
 return {job,trust,project,staged:()=>staged};
}
const progress="process.send({type:'progress',receivedBytes:1,totalBytes:2,bytesPerSecond:1});";
const complete="process.send({type:'complete',available:true,version:'1.1.1'});";
for(const [scenario,code] of [
 ['uncaught exception after receiving data',progress+"setImmediate(()=>{throw Error('download failure')});"],
 ['exception after a success message',complete+"setImmediate(()=>{throw Error('late failure')});"],
 ['no completion message','process.exitCode=0;'],
 ['false success without a bundle',complete],
 ['bad progress', "process.send({type:'progress',receivedBytes:-1});"+complete]
]){
 test('Windows worker rejects '+scenario+' without taking down the parent', {timeout:10000},async t=>{
  const {job,staged,project}=await fixture(t,code);
  assert.ok(job.prepareOneClick('1.1.1'));
  await job.waitForIdle();
  assert.equal(job.status().phase,'failed');
  assert.equal(staged(),0);
  assert.deepEqual(await readdir(join(project,'update-downloads')),[]);
 });
}
test('Windows worker cancellation waits for exit without staging',{timeout:10000},async t=>{
 const {job,staged}=await fixture(t,progress+'setInterval(()=>{},1000);');
 assert.ok(job.prepareOneClick('1.1.1'));
 for(let i=0;i<400&&job.status().phase!=='downloading';i++)await delay(10);
 assert.equal(job.status().phase,'downloading');
 assert.ok(job.cancel());
 await job.waitForIdle();
 assert.equal(job.status().phase,'cancelled');
 assert.equal(staged(),0);
});
for(const tamper of [false,true])test('Real worker with synthetic HTTPS response, archive changed = '+tamper,{timeout:10000},async t=>{
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const zip=Buffer.from('sample');
 const manifest=Buffer.from(JSON.stringify({version:'1.1.1',platform:'windows',product:'ARS Distributor',sha256:createHash('sha256').update(zip).digest('hex')}));
 const assets={'release.zip':tamper?'changed':zip.toString(),'manifest.json':manifest.toString(),'manifest.sig':sign('sha256',manifest,privateKey).toString('base64')};
 const mock=`globalThis.fetch=async u=>{
   const key=u.pathname.split('/').pop(), value=${JSON.stringify(assets)}[key];
   const body=Buffer.from(value,key==='manifest.sig'?'base64':'utf8');
   return new Response(body,{headers:{'content-length':String(body.length)}});
 };`;
 const worker=await readFile(new URL('../scripts/download-signed-update.mjs',import.meta.url),'utf8');
 const {job,trust,staged,project}=await fixture(t,mock+worker);
 await writeFile(trust,publicKey.export({format:'pem',type:'spki'}));
 assert.ok(job.prepareOneClick('1.1.1'));
 await job.waitForIdle();
 assert.equal(job.status().phase,tamper?'failed':'build-staged');
 assert.equal(staged(),tamper?0:1);
 // A failure before worker startup must not count as tamper rejection.
 if(tamper)assert.deepEqual(await readdir(join(project,'update-downloads')),[]);
 else assert.equal(job.status().receivedBytes,zip.length);
});
