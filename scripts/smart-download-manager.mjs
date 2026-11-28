// RS Nextward verified package downloader. No install or database operations.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, stat, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function downloadVerified({url, sha256, cacheDir, name, onProgress=()=>{}, attempts=3, fetcher=fetch}) {
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.username || source.password) throw new Error('HTTPS package source required');
  if (!/^[a-f0-9]{64}$/.test(sha256) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(name)) throw new Error('Invalid trusted package metadata');
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 5) throw new Error('Invalid retry limit');
  await mkdir(cacheDir,{recursive:true});
  const target=join(cacheDir,sha256+'-'+name);
  try {
    if (await digest(target) !== sha256) throw new Error('Cached package checksum mismatch; retain for inspection');
    const size=(await stat(target)).size;
    onProgress({state:'cached',received:size,total:size,speed:null,eta:null});
    return target;
  } catch(error) { if(error.code!=='ENOENT') throw error; }
  for(let attempt=1;attempt<=attempts;attempt++){
    const partial=target+'.'+randomUUID()+'.partial';
    let handle;
    let response;
    try {
      response=await fetcher(source,{redirect:'error',headers:{'accept-encoding':'identity'},signal:AbortSignal.timeout(300000)});
      if(!response.ok || !response.body) throw new Error('Package download unavailable');
      const encoding=response.headers.get('content-encoding');
      if(encoding && encoding!=='identity') throw new Error('Unexpected content encoding');
      const length=response.headers.get('content-length');
      const total=length!==null && /^\d+$/.test(length) && Number.isSafeInteger(Number(length)) ? Number(length):null;
      let received=0;
      const started=performance.now();
      const hash=createHash('sha256');
      handle=await open(partial,'wx',0o600);
      for await(const chunk of response.body){
        await handle.writeFile(chunk);
        hash.update(chunk);
        received+=chunk.byteLength;
        if(total!==null && received>total) throw new Error('Package exceeds declared size');
        const seconds=Math.max((performance.now()-started)/1000,0.001);
        const speed=received/seconds;
        onProgress({state:'downloading',attempt,received,total,speed,eta:total!==null&&speed>0?(total-received)/speed:null});
      }
      if(total!==null && received!==total) throw new Error('Incomplete package');
      if(hash.digest('hex')!==sha256) throw new Error('Package checksum mismatch');
      await handle.sync(); await handle.close(); handle=null;
      // Publish without overwriting an existing verified package.
      try { await link(partial,target); } catch(error) {
        if(error.code!=='EEXIST'||await digest(target)!==sha256) throw error;
      }
      onProgress({state:'verified',received,total:received,speed:null,eta:0});
      return target;
    } catch(error) {
      if(attempt===attempts) throw error;
      onProgress({state:'retry',attempt,received:0,total:null,speed:null,eta:null});
    } finally {
      if(handle) await handle.close();
      if(response?.body && !response.body.locked) await response.body.cancel().catch(()=>{});
      await unlink(partial).catch(error=>{if(error.code!=='ENOENT')throw error;});
    }
  }
}
