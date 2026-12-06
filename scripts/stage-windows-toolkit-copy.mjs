// Trusted support media entry; never import or execute candidate code.
// Production key is pinned independently of the supplied toolkit package.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,createPublicKey} from 'node:crypto';
import {verifySignedToolkitInventory} from './windows-maintenance-toolkit-inventory.mjs';
import {copyVerifiedToolkitTree} from './windows-toolkit-copy.mjs';
const pin='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6';
const sha=b=>createHash('sha256').update(b).digest('hex');
async function bounded(p,limit){
 const st=await lstat(p);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size<1||st.size>limit||(await realpath(p)).toLowerCase()!==p.toLowerCase())throw Error('Invalid toolkit evidence path.');
 const b=await readFile(p);if(b.length!==st.size)throw Error('Toolkit evidence size changed.');return b;
}
try{
 const [mode,source,target,manifestPath,sigPath,version,commit,sourceArchiveDigest,...extra]=process.argv.slice(2);
 if(process.platform!=='win32'||!['copy','verify'].includes(mode)||extra.length||!sourceArchiveDigest)throw Error('Explicit Windows toolkit staging arguments required.');
 const key=await bounded(fileURLToPath(new URL('../release-trust/release-signing-public.pem',import.meta.url)),65536);
 if(sha(createPublicKey(key).export({type:'spki',format:'der'}))!==pin)throw Error('Publisher key fingerprint mismatch.');
 const manifest=await bounded(resolve(manifestPath),64*1024*1024),signature=await bounded(resolve(sigPath),16384);
 const options={manifest,signature,publicKey:key,expectedKeyDigest:sha(key),identity:{version,commit,sourceArchiveDigest}};
 if(mode==='copy'){
  await verifySignedToolkitInventory(resolve(source),options);
  await copyVerifiedToolkitTree(resolve(source),resolve(target),JSON.parse(manifest.toString('utf8')).entries);
 }
 const result=await verifySignedToolkitInventory(resolve(target),options);
 console.log(JSON.stringify(result));
}catch{console.error('ARS_TOOLKIT_STAGING_VERIFICATION_FAILED');process.exitCode=1;}
