// Download-only coordinator. No extraction, database migration, or activation.
import {lstat,realpath,mkdir,mkdtemp,rm,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fetchSignedUpdate} from './download-signed-update.mjs';
import {readDesktopFeedConfig} from './desktop-update-monitor.mjs';
function isNewer(current,offered){
 if(![current,offered].every(v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/.test(v)))return false;
 const a=current.split('.').map(Number),b=offered.split('.').map(Number),i=b.findIndex((v,j)=>v!==a[j]);return i>=0&&b[i]>a[i];
}
async function plainDirectory(path){
 const info=await lstat(path);
 const canonical=await realpath(path);
 if(!info.isDirectory()||info.isSymbolicLink()||(process.platform==='win32'?canonical.toLowerCase()!==resolve(path).toLowerCase():canonical!==resolve(path)))throw Error('Invalid update storage directory.');
}
export function createDesktopDownload({state,platform,currentVersion,download=fetchSignedUpdate,configReader=readDesktopFeedConfig}){
 let status={phase:'idle',version:null,receivedBytes:0,totalBytes:null,bytesPerSecond:0},active=null,controller=null;
 async function perform(version,signal){
  let attempt;
  try{
   await plainDirectory(state);
   const config=await configReader(state);
   if(!config)throw Error('Trusted feed unavailable.');
   const root=join(state,'update-downloads');await mkdir(root,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});await plainDirectory(root);
   attempt=await mkdtemp(join(root,'download-'));
   const output=join(attempt,'bundle');
   const result=await download({feed:config.feed,publicKey:config.trust,platform,expectedVersion:version,output,signal,onProgress:progress=>{status={...status,...progress,phase:'downloading'};}});
   signal.throwIfAborted();
   if(result.available!==true||result.version!==version)throw Error('Signed release changed.');
   // Keep only a verified bundle. Display paths locally; never accept paths from the browser.
   status={...status,phase:'verified',bytesPerSecond:0,finishedAt:new Date().toISOString(),bundleFolder:output};
  }catch(e){
   if(attempt)await rm(attempt,{recursive:true,force:true}).catch(()=>{});
   status={...status,phase:signal.aborted?'cancelled':'failed',bytesPerSecond:0,finishedAt:new Date().toISOString()};
  }
 }
 return {
  status:()=>({...status}),
  start(version){
   if(active||!isNewer(currentVersion,version))return false;
   if(status.phase==='verified'&&status.version===version)return false;
   controller=new AbortController();status={phase:'checking-signature',version,receivedBytes:0,totalBytes:null,bytesPerSecond:0};
   active=perform(version,controller.signal).finally(()=>{active=null;controller=null;});return true;
  },
  cancel(){if(!controller)return false;controller.abort();return true;},
  async stop(){controller?.abort();await active;}
 };
}
