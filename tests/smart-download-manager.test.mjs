import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadVerified } from '../scripts/smart-download-manager.mjs';

const payload=Buffer.from('verified dependency fixture');
const sha256=createHash('sha256').update(payload).digest('hex');
async function fixture(t){
 const cacheDir=await mkdtemp(join(tmpdir(),'ars-download-'));
 t.after(()=>rm(cacheDir,{recursive:true,force:true}));
 return {url:'https://example.invalid/package',sha256,cacheDir,name:'dependency.bin'};
}
test('measures exact bytes and total, verifies and reuses cache',async t=>{
 const options=await fixture(t), events=[];
 const file=await downloadVerified({...options,onProgress:e=>events.push(e),fetcher:async()=>new Response(payload,{headers:{'content-length':String(payload.length)}})});
 assert.deepEqual(await readFile(file),payload);
 assert.ok(events.some(e=>e.state==='downloading'&&e.received===payload.length&&e.total===payload.length&&e.speed>0));
 assert.equal(events.at(-1).state,'verified');
 assert.equal(await downloadVerified({...options,fetcher:()=>{throw Error('cache missed');}}),file);
});
test('unknown length is not fabricated',async t=>{
 const options=await fixture(t), events=[];
 await downloadVerified({...options,onProgress:e=>events.push(e),fetcher:async()=>new Response(payload)});
 assert.equal(events.find(e=>e.state==='downloading').total,null);
 assert.equal(events.at(-1).total,payload.length);
});
test('retries failed transfer without retaining partial files',async t=>{
 const options=await fixture(t);
 let calls=0;
 await downloadVerified({...options,fetcher:async()=>new Response(++calls===1?'wrong':payload)});
 assert.equal(calls,2);
 assert.equal((await readdir(options.cacheDir)).length,1);
});
test('rejects invalid checksum and truncated transfer',async t=>{
 const options=await fixture(t);
 await assert.rejects(downloadVerified({...options,attempts:1,fetcher:async()=>new Response('wrong')}),/checksum/);
 await assert.rejects(downloadVerified({...options,attempts:1,fetcher:async()=>new Response(payload,{headers:{'content-length':'1000'}})}),/Incomplete/);
 assert.deepEqual(await readdir(options.cacheDir),[]);
});
test('rejects insecure URL and traversal metadata',async t=>{
 const options=await fixture(t);
 await assert.rejects(downloadVerified({...options,url:'http://example.invalid/'}),/HTTPS/);
 await assert.rejects(downloadVerified({...options,name:'../escape'}),/metadata/);
});
