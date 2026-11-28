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

test('resumes a broken stream using a strong ETag and validated range',async t=>{
 const options=await fixture(t), events=[];
 const first=payload.subarray(0,8), rest=payload.subarray(8);
 let calls=0, reads=0;
 const file=await downloadVerified({...options,onProgress:e=>events.push(e),fetcher:async(url,opts)=>{
  if(++calls===1){
   const stream=new ReadableStream({pull(controller){
    if(reads++===0)controller.enqueue(first);else controller.error(new Error('connection lost'));
   }});
   return new Response(stream,{headers:{etag:'"fixture-v1"','content-length':String(payload.length)}});
  }
  assert.equal(opts.headers.range,'bytes=8-');
  assert.equal(opts.headers['if-range'],'"fixture-v1"');
  return new Response(rest,{status:206,headers:{etag:'"fixture-v1"','content-range':'bytes 8-'+(payload.length-1)+'/'+payload.length,'content-length':String(rest.length)}});
 }});
 assert.equal(calls,2);
 assert.deepEqual(await readFile(file),payload);
 assert.ok(events.some(e=>e.state==='retry'&&e.received===8));
 assert.equal((await readdir(options.cacheDir)).length,1);
});
test('range ignored by server safely restarts full transfer',async t=>{
 const options=await fixture(t);
 let calls=0,reads=0;
 const file=await downloadVerified({...options,fetcher:async(url,opts)=>{
  if(++calls===1)return new Response(new ReadableStream({pull(c){if(reads++===0)c.enqueue(payload.subarray(0,8));else c.error(Error('lost'));}}),{headers:{etag:'"old"','content-length':String(payload.length)}});
  assert.equal(opts.headers.range,'bytes=8-');
  return new Response(payload,{headers:{etag:'"new"','content-length':String(payload.length)}});
 }});
 assert.deepEqual(await readFile(file),payload);
 assert.equal(calls,2);
});
test('invalid range response is discarded and never published',async t=>{
 const options=await fixture(t);
 let calls=0,reads=0;
 await assert.rejects(downloadVerified({...options,attempts:2,fetcher:async()=>{
  if(++calls===1)return new Response(new ReadableStream({pull(c){if(reads++===0)c.enqueue(payload.subarray(0,8));else c.error(Error('lost'));}}),{headers:{etag:'"v1"','content-length':String(payload.length)}});
  return new Response(payload.subarray(8),{status:206,headers:{etag:'"v2"','content-range':'bytes 8-'+(payload.length-1)+'/'+payload.length}});
 }}),/Invalid resume response/);
 assert.deepEqual(await readdir(options.cacheDir),[]);
});
test('resumed bytes still require full file checksum verification',async t=>{
 const options=await fixture(t);
 let calls=0,reads=0;
 await assert.rejects(downloadVerified({...options,attempts:2,fetcher:async()=>{
  if(++calls===1)return new Response(new ReadableStream({pull(c){if(reads++===0)c.enqueue(payload.subarray(0,8));else c.error(Error('lost'));}}),{headers:{etag:'"v1"','content-length':String(payload.length)}});
  return new Response(Buffer.alloc(payload.length-8),{status:206,headers:{etag:'"v1"','content-range':'bytes 8-'+(payload.length-1)+'/'+payload.length}});
 }}),/checksum mismatch/);
 assert.deepEqual(await readdir(options.cacheDir),[]);
});

test('persistent download resumes in a subsequent invocation after retry exhaustion',async t=>{
 const options=await fixture(t);
 let reads=0;
 await assert.rejects(downloadVerified({...options,persistent:true,attempts:1,fetcher:async()=>new Response(new ReadableStream({pull(c){if(reads++===0)c.enqueue(payload.subarray(0,8));else c.error(Error('connection lost'));}}),{headers:{etag:'"persistent-v1"','content-length':String(payload.length)}})}),/connection lost/);
 const pending=await readdir(options.cacheDir);
 assert.equal(pending.filter(x=>x.endsWith('.partial')).length,1);
 assert.equal(pending.filter(x=>x.endsWith('.partial.json')).length,1);
 assert.equal(pending.filter(x=>x.endsWith('.lock')).length,0);
 const file=await downloadVerified({...options,persistent:true,fetcher:async(url,opts)=>{
  assert.equal(opts.headers.range,'bytes=8-');
  assert.equal(opts.headers['if-range'],'"persistent-v1"');
  return new Response(payload.subarray(8),{status:206,headers:{etag:'"persistent-v1"','content-range':'bytes 8-'+(payload.length-1)+'/'+payload.length}});
 }});
 assert.deepEqual(await readFile(file),payload);
 assert.equal((await readdir(options.cacheDir)).length,1);
});
test('persistent recovery does not publish corrupt partial content',async t=>{
 const options=await fixture(t);
 let reads=0;
 await assert.rejects(downloadVerified({...options,persistent:true,attempts:1,fetcher:async()=>new Response(new ReadableStream({pull(c){if(reads++===0)c.enqueue(Buffer.alloc(8));else c.error(Error('lost'));}}),{headers:{etag:'"v1"','content-length':String(payload.length)}})}));
 await assert.rejects(downloadVerified({...options,persistent:true,attempts:1,fetcher:async()=>new Response(payload.subarray(8),{status:206,headers:{etag:'"v1"','content-range':'bytes 8-'+(payload.length-1)+'/'+payload.length}})}),/checksum mismatch/);
 assert.deepEqual(await readdir(options.cacheDir),[]);
});

test('persistent download mutex rejects concurrent writers and releases after completion',async t=>{
 const options=await fixture(t);
 let entered,release;
 const ready=new Promise(resolve=>{entered=resolve;});
 const gate=new Promise(resolve=>{release=resolve;});
 const first=downloadVerified({...options,persistent:true,fetcher:async()=>{entered();await gate;return new Response(payload);}});
 await ready;
 try{
  await assert.rejects(downloadVerified({...options,persistent:true,fetcher:async()=>{throw Error('second writer reached network');}}),error=>error.code==='EADDRINUSE');
 }finally{release();await first;}
 await rm(join(options.cacheDir,sha256+'-'+options.name));
 const file=await downloadVerified({...options,persistent:true,fetcher:async()=>new Response(payload)});
 assert.deepEqual(await readFile(file),payload);
});
