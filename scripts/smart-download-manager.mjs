// RS Nextward verified package downloader. No install or database operations.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, stat, link, unlink, readFile, writeFile, rename, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { performance } from 'node:perf_hooks';

// OS-owned loopback mutex: no stale filesystem lock after process termination.
 // A port collision fails closed rather than allowing concurrent writes.
 async function acquireDownloadLock(key) {
   const port=49152+(createHash('sha256').update(key).digest().readUInt16BE(0)%16384);
   const server=createServer(socket=>socket.destroy());
   await new Promise((resolve,reject)=>{
     server.once('error',reject);
     server.listen({host:'127.0.0.1',port,exclusive:true},()=>{
       server.removeListener('error',reject);
       resolve();
     });
   });
   return ()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }

async function digest(file, algorithm) {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function downloadVerified({url, sha256, sha512, cacheDir, name, onProgress=()=>{}, attempts=3, fetcher=fetch, persistent=false}) {
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.username || source.password) throw new Error('HTTPS package source required');
  const algorithm=sha512===undefined?'sha256':'sha512';
  const expected=sha512??sha256;
  if (typeof expected!=='string' || !(algorithm==='sha512'?/^[a-f0-9]{128}$/:/^[a-f0-9]{64}$/).test(expected) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(name)) throw new Error('Invalid trusted package metadata');
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 5) throw new Error('Invalid retry limit');
  await mkdir(cacheDir,{recursive:true});
  const target=join(cacheDir,expected+'-'+name);
  try {
    if (await digest(target,algorithm) !== expected) throw new Error('Cached package checksum mismatch; retain for inspection');
    const size=(await stat(target)).size;
    onProgress({state:'cached',received:size,total:size,speed:null,eta:null});
    return target;
  } catch(error) { if(error.code!=='ENOENT') throw error; }
  // Private per-invocation partial file; retain only across bounded retries.
  // A strong ETag is required before requesting continuation of a response.
  // An excluded Windows TCP port can deny bind even to an ordinary user.
  // A private partial never shares the persistent journal or partial path.
  // The final cache publication is still atomic and digest checked.
  let lock;
  if(persistent){
    const legacyLock=target+'.partial.lock';
    try {await lstat(legacyLock);throw new Error('Legacy download lock exists; close older Setup and contact support');}
    catch(error){if(error.code!=='ENOENT')throw error;}
    try {lock=await acquireDownloadLock(expected+'-'+name);}
    catch(error){
      if(error.code!=='EACCES')throw error;
      persistent=false;
      onProgress({state:'private-download',reason:'persistent-lock-access-denied'});
    }
  }
  const partial=persistent?target+'.partial':target+'.'+randomUUID()+'.partial';
  const journal=partial+'.json';
  let retain=false, received=0, validator=null, knownTotal=null;
  const remove=async file=>unlink(file).catch(error=>{if(error.code!=='ENOENT')throw error;});
  const reset=async()=>{await remove(partial);if(persistent)await remove(journal);received=0;validator=null;knownTotal=null;};
  const checkpoint=async()=>{
    if(!persistent || !validator)return;
    const temp=journal+'.'+randomUUID()+'.tmp';
    try{
      await writeFile(temp,JSON.stringify({source:source.href,expected,validator,total:knownTotal}),{flag:'wx',mode:0o600});
      await rename(temp,journal);
    }finally{await remove(temp);}
  };
  try {
    if(persistent){
      try{
        const metaStat=await lstat(journal), partStat=await lstat(partial);
        if(!metaStat.isFile()||!partStat.isFile()||metaStat.size>16384)throw new Error('Invalid recovery record');
        const meta=JSON.parse(await readFile(journal,'utf8'));
        if(meta.source!==source.href||meta.expected!==expected||typeof meta.validator!=='string'||!/^"[^"\r\n]+"$/.test(meta.validator)||!(meta.total===null||Number.isSafeInteger(meta.total)&&meta.total>partStat.size)||partStat.size<=0)throw new Error('Invalid recovery record');
        received=partStat.size;validator=meta.validator;knownTotal=meta.total;
      }catch(error){
        if(error.code && error.code!=='ENOENT')throw error;
        await reset();
      }
    }
    for(let attempt=1;attempt<=attempts;attempt++){
      let handle, response;
      let resumable=false;
      try {
        const offset=validator ? received : 0;
        const headers={'accept-encoding':'identity'};
        if(offset>0){headers.range='bytes='+offset+'-';headers['if-range']=validator;}
        response=await fetcher(source,{redirect:'error',headers,signal:AbortSignal.timeout(300000)});
        if(!response.ok || !response.body) throw new Error('Package download unavailable');
        const encoding=response.headers.get('content-encoding');
        if(encoding && encoding!=='identity') throw new Error('Unexpected content encoding');
        const length=response.headers.get('content-length');
        const responseLength=length!==null && /^\d+$/.test(length) && Number.isSafeInteger(Number(length)) ? Number(length):null;
        const etag=response.headers.get('etag');
        let total;
        if(response.status===206){
          const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')??'');
          if(!offset || !range || etag!==validator || !range.slice(1).every(v=>Number.isSafeInteger(Number(v)))) throw new Error('Invalid resume response');
          const [first,last,size]=range.slice(1).map(Number);
          if(first!==offset || last!==size-1 || first>last || (knownTotal!==null && size!==knownTotal) || (responseLength!==null && responseLength!==last-first+1)) throw new Error('Invalid resume range');
          total=size;
          handle=await open(partial,'r+');
          if((await handle.stat()).size!==offset) throw new Error('Partial file size mismatch');
          await handle.close();handle=null;
          handle=await open(partial,'a');
        } else if(response.status===200){
          await reset();
          total=responseLength;
          handle=await open(partial,'wx',0o600);
        } else throw new Error('Unexpected package response');
        validator=typeof etag==='string' && /^"[^"\r\n]+"$/.test(etag)?etag:null;
        knownTotal=total;
        resumable=Boolean(validator);
        await checkpoint();
        const started=performance.now(), initial=received;
        for await(const chunk of response.body){
          if(total!==null && received+chunk.byteLength>total){resumable=false;throw new Error('Package exceeds declared size');}
          await handle.writeFile(chunk);
          received+=chunk.byteLength;
          const seconds=Math.max((performance.now()-started)/1000,0.001);
          const speed=(received-initial)/seconds;
          onProgress({state:'downloading',attempt,received,total,speed,eta:total!==null&&speed>0?(total-received)/speed:null});
        }
        if(total!==null && received!==total) throw new Error('Incomplete package');
        resumable=false;
        await handle.sync();await handle.close();handle=null;
        if(await digest(partial,algorithm)!==expected) throw new Error('Package checksum mismatch');
        try { await link(partial,target); } catch(error) {
          if(error.code!=='EEXIST'||await digest(target,algorithm)!==expected) throw error;
        }
        onProgress({state:'verified',received,total:received,speed:null,eta:0});
        return target;
      } catch(error) {
        if(handle){await handle.close();handle=null;}
        if(!resumable || received===0 || (knownTotal!==null && received>=knownTotal)) await reset();
        if(attempt===attempts){retain=persistent && resumable && received>0 && (knownTotal===null||received<knownTotal);throw error;}
        onProgress({state:'retry',attempt,received,total:knownTotal,speed:null,eta:null});
      } finally {
        if(handle) await handle.close();
        if(response?.body && !response.body.locked) await response.body.cancel().catch(()=>{});
      }
    }
  } finally {
    try {if(!retain)await reset();}finally{if(lock)await lock();}
  }
}
