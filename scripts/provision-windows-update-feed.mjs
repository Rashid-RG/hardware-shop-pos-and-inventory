// Owner-approved, post-publication provisioning. Never changes an installed key.
import {createHash,createPublicKey} from 'node:crypto';
import {lstat,readFile,open,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyPublishedUpdateFeed} from './verify-published-update-feed.mjs';
const base='https://ars-distributors-updates.onrender.com/';
const fingerprint='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6';
const feed=new URL('windows/',base).href;
async function installedTrust(state){
 const dir=await lstat(state);
 if(!dir.isDirectory()||dir.isSymbolicLink()||(await realpath(state)).toLowerCase()!==resolve(state).toLowerCase())throw Error('Invalid installed state directory.');
 const trust=join(state,'release-signing-public.pem'),info=await lstat(trust);
 if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>65536)throw Error('Invalid installed trust file.');
 const key=createPublicKey(await readFile(trust));
 if(createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')!==fingerprint)throw Error('Installed signing key fingerprint differs; do not replace it.');
 return trust;
}
export async function provisionWindowsUpdateFeed({state,version,commit,confirmation,windowsOnly=false,verifyPublication=verifyPublishedUpdateFeed}){
 if(confirmation!=='PROVISION VERIFIED WINDOWS FEED'||!/^\d+\.\d+\.\d+$/.test(version)||! /^[a-f0-9]{40}$/.test(commit))throw Error('Exact owner-approved published version and commit required.');
 const trust=await installedTrust(state),target=join(state,'release-feed-url.txt');
 async function existing(){
  let info;try{info=await lstat(target);}catch(error){if(error.code==='ENOENT')return false;throw error;}
  if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>2048||(await readFile(target,'utf8')).trim()!==feed)throw Error('Existing feed configuration differs; no replacement performed.');
  return true;
 }
 await existing();
 const result=await verifyPublication(base,version,trust,commit,{windowsOnly});
 if((windowsOnly && (result?.platforms?.length!==1 || result.platforms[0]!=='windows'))||result?.version!==version||result.commit!==commit||result.signaturesVerified!==true||result.archivesVerified!==true||result.statusVerified!==true)throw Error('Approved publication verification incomplete.');
 await installedTrust(state);
 if(!await existing()){
  const file=await open(target,'wx',0o600);
  try{await file.writeFile(feed+'\n');await file.sync();}finally{await file.close();}
 }
 return {configured:true,version,commit,activationAllowed:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [version,commit,confirmation,...extra]=process.argv.slice(2);
  const windowsOnly=extra.length===1 && extra[0]==='--windows-only';
  if(process.platform!=='win32'||!process.env.LOCALAPPDATA||(extra.length&&!windowsOnly))throw Error('Run on the registered Windows installation.');
  console.log(JSON.stringify(await provisionWindowsUpdateFeed({state:join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'),version,commit,confirmation,windowsOnly})));
 }catch(error){console.error(error.message);process.exitCode=1;}
}
