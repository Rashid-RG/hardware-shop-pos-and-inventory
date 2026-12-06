// Verify a signed offline dependency inventory before exposing any package paths.
// The caller must supply the pinned RS Nextward public key, not a key from the bundle.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile,lstat,realpath,writeFile } from 'node:fs/promises';
import { join,resolve } from 'node:path';
const fingerprint='5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6';
const kinds=new Set(['node-runtime','docker-installer','docker-apt-package','postgres-image','npm-tarball']);
export async function verifyOfflineBundle({directory,publicKey,platform=process.platform,arch=process.arch,expectedFingerprint=fingerprint}){
 const key=createPublicKey(publicKey);
 if(key.asymmetricKeyType!=='rsa'||createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')!==expectedFingerprint)throw new Error('Untrusted bundle signing key');
 const root=resolve(directory);
 if(await realpath(root)!==root)throw new Error('Bundle directory must not be redirected');
 async function regular(name){
  if(typeof name!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(name)||name.endsWith('.'))throw new Error('Invalid bundle filename');
  const file=join(root,name),info=await lstat(file);
  if(!info.isFile()||info.isSymbolicLink()||await realpath(file)!==file)throw new Error('Invalid bundle file: '+name);
  return {file,info};
 }
 const manifestFile=await regular('offline-bundle.json');
 const signatureFile=await regular('offline-bundle.sig');
 if(manifestFile.info.size>2*1024*1024||signatureFile.info.size>8192)throw new Error('Invalid bundle metadata size');
 const bytes=await readFile(manifestFile.file);
 const signature=await readFile(signatureFile.file);
 if(!verify('sha256',bytes,key,signature))throw new Error('Offline bundle signature mismatch');
 const manifest=JSON.parse(bytes.toString('utf8'));
 if(manifest.version!==1||manifest.platform!==platform||manifest.arch!==arch||!Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>2000)throw new Error('Unsupported offline bundle manifest');
 const names=new Set(),files=[];
 for(const entry of manifest.files){
  if(!entry||!kinds.has(entry.kind)||typeof entry.name!=='string'||names.has(entry.name.toLowerCase())||!Number.isSafeInteger(entry.size)||entry.size<=0||typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256))throw new Error('Invalid bundle package metadata');
  names.add(entry.name.toLowerCase());
  const {file,info}=await regular(entry.name);
  if(info.size!==entry.size)throw new Error('Offline bundle size mismatch: '+entry.name);
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  if(hash.digest('hex')!==entry.sha256)throw new Error('Offline bundle checksum mismatch: '+entry.name);
  files.push({...entry,file});
 }
 return files;
}

// Inventory only: publisher provenance must be checked by the release owner before signing.
export async function buildOfflineManifest({directory,platform,arch,entries}){
 if(!['win32','linux'].includes(platform)||arch!=='x64'||!Array.isArray(entries)||!entries.length||entries.length>2000)throw new Error('Unsupported offline bundle target');
 const root=await realpath(resolve(directory)),names=new Set(),files=[];
 for(const entry of entries){
  const {name,kind}=entry;
  if(!kinds.has(kind)||typeof name!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(name)||name.endsWith('.')||/^(offline-bundle\.(json|sig)|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)||names.has(name.toLowerCase()))throw new Error('Invalid inventory entry');
  names.add(name.toLowerCase());
  const file=join(root,name),info=await lstat(file);
  if(!info.isFile()||await realpath(file)!==file||info.size<=0||!Number.isSafeInteger(info.size))throw new Error('Invalid inventory file');
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  files.push({name,kind,size:info.size,sha256:hash.digest('hex')});
 }
 files.sort((a,b)=>a.name.localeCompare(b.name,'en'));
 const bytes=JSON.stringify({version:1,platform,arch,files},null,2)+'\n';
 await writeFile(join(root,'offline-bundle.json'),bytes,{flag:'wx',mode:0o600});
 return files;
}
