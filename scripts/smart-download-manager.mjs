// RS Nextward verified package downloader. No install or database operations.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, stat, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

async function digest(file, algorithm) {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function downloadVerified({url, sha256, sha512, cacheDir, name, onProgress=()=>{}, attempts=3, fetcher=fetch}) {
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
  const partial=target+'.'+randomUUID()+'.partial';
  let received=0, validator=null, knownTotal=null;
  try {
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
          received=0;
          total=responseLength;
          await unlink(partial).catch(error=>{if(error.code!=='ENOENT')throw error;});
          handle=await open(partial,'wx',0o600);
        } else throw new Error('Unexpected package response');
        validator=typeof etag==='string' && /^"[^"\r\n]+"$/.test(etag)?etag:null;
        knownTotal=total;
        resumable=Boolean(validator);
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
        if(attempt===attempts) throw error;
        if(!resumable || received===0 || (knownTotal!==null && received>=knownTotal)){
          await unlink(partial).catch(error=>{if(error.code!=='ENOENT')throw error;});
          received=0;validator=null;knownTotal=null;
        }
        onProgress({state:'retry',attempt,received,total:knownTotal,speed:null,eta:null});
      } finally {
        if(handle) await handle.close();
        if(response?.body && !response.body.locked) await response.body.cancel().catch(()=>{});
      }
    }
  } finally {
    await unlink(partial).catch(error=>{if(error.code!=='ENOENT')throw error;});
  }
}
