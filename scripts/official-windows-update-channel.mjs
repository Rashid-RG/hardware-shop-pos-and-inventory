// Local discovery configuration only. Never claims a publication or archive
// is verified. The downloader and installed coordinator retain their checks.
import {createHash,createPublicKey} from 'node:crypto';
import {lstat,readFile,open,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
export const officialWindowsFeedBase='https://ars-distributors-updates.onrender.com/';
export const officialWindowsFeed=new URL('windows/',officialWindowsFeedBase).href;
const fingerprint='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6';
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export async function verifyOfficialInstalledTrust(state){
 const dir=await lstat(state);
 if(!dir.isDirectory()||dir.isSymbolicLink()||!same(await realpath(state),resolve(state)))throw Error('Invalid installed state directory.');
 const trust=join(state,'release-signing-public.pem'),info=await lstat(trust);
 if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size<1||info.size>65536||!same(await realpath(trust),trust))throw Error('Invalid installed trust file.');
 const key=createPublicKey(await readFile(trust));
 if(createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')!==fingerprint)throw Error('Installed signing key fingerprint differs; do not replace it.');
 return trust;
}
export async function configureOfficialWindowsDiscovery(state){
 await verifyOfficialInstalledTrust(state);
 const target=join(state,'release-feed-url.txt');
 const existing=async()=>{
  let info;try{info=await lstat(target);}catch(error){if(error.code==='ENOENT')return false;throw error;}
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size<1||info.size>2048||!same(await realpath(target),target)||(await readFile(target,'utf8')).trim()!==officialWindowsFeed)throw Error('Existing feed configuration differs; no replacement performed.');
  return true;
 };
 if(!await existing()){
  await verifyOfficialInstalledTrust(state);
  let file;
  try{file=await open(target,'wx',0o600);}
  catch(error){if(error.code!=='EEXIST')throw error;}
  if(file){try{await file.writeFile(officialWindowsFeed+'\n');await file.sync();}finally{await file.close();}}
 }
 await verifyOfficialInstalledTrust(state);
 if(!await existing())throw Error('Official channel configuration unavailable.');
 return Object.freeze({configured:true,discoveryOnly:true,publicationVerified:false,archivesVerified:false,activationAllowed:false});
}
