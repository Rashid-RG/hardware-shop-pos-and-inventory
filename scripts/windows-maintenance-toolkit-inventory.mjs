// Publisher-signed complete toolkit inventory, independent of the ordinary
// local prepared fingerprint. Trusted support/launcher code must supply the
// independently pinned public-key digest and approved release identity.
// Observation only. No candidate code is imported, run or selected.
import {open,lstat,realpath,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {createHash,createPublicKey,verify} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const version=v=>typeof v==='string'&&/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(v);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs','nlink'].every(k=>a[k]===b[k]);
const sha=b=>createHash('sha256').update(b).digest('hex');
const kind='ars-windows-maintenance-toolkit-inventory-v1';
const maxEntries=200000,maxBytes=2*1024*1024*1024,maxManifest=64*1024*1024;
const required=[
 'package.json','package-lock.json','scripts/windows-maintenance-center.ps1',
 'scripts/installed-coordinator-entry.mjs','scripts/windows-installed-native-host.mjs',
 'scripts/windows-installed-update-native.ps1','scripts/show-windows-installed-update.ps1',
 'scripts/windows-repair-runtime-binding.mjs','scripts/start-local.ps1',
 'installer-runtime/maintenance-supervisor.exe','installer-runtime/desktop-host/ARS-Distributors.exe',
 'installer-runtime/desktop-host/Microsoft.Web.WebView2.Core.dll',
 'installer-runtime/desktop-host/Microsoft.Web.WebView2.WinForms.dll',
 'installer-runtime/desktop-host/WebView2Loader.dll',
 'node_modules/pg/package.json','node_modules/dotenv/package.json',
 'dist/server.cjs','dist/index.html'
];
const flags={executionAllowed:false,migrationAllowed:false,activationAllowed:false,startupAllowed:false};
function releaseIdentity(r){
 if(!version(r?.version)||typeof r.commit!=='string'||!/^[a-f0-9]{40}$/.test(r.commit)||!hex(r.sourceArchiveDigest))throw Error('Approved exact toolkit release identity required.');
 return {version:r.version,commit:r.commit,sourceArchiveDigest:r.sourceArchiveDigest};
}
function component(n){
 if(!/^[a-zA-Z0-9_.@+ -]+$/.test(n)||n==='.'||n==='..'||/[. ]$/.test(n)||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(n)||/^(?:\.git|\.env(?:\.|$)|uploads|backups|cloud-credentials|rclone\.conf)$/i.test(n)||/^\.env/i.test(n)||/\.(pem|key|p12|pfx|dpapi|dump|backup|sqlite|db)$/i.test(n))throw Error('Unsafe or runtime-specific toolkit member.');
}
async function plain(p,dir){
 if(!isAbsolute(p)||!same(resolve(p),p)||!same(await realpath(p),p))throw Error('Invalid toolkit path.');
 const s=await lstat(p);
 if(s.isSymbolicLink()||(dir?!s.isDirectory():!s.isFile()||s.nlink!==1))throw Error('Invalid toolkit entry type or link.');
 return s;
}
async function file(p,max,collect=false){
 const a=await plain(p,false);
 if(a.size<0||a.size>max)throw Error('Toolkit file exceeds bound.');
 const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(a,await fd.stat()))throw Error('Toolkit file replaced.');
  const h=createHash('sha256'),chunks=[],buffer=Buffer.allocUnsafe(1024*1024);
  let offset=0;
  while(offset<a.size){
   const {bytesRead}=await fd.read(buffer,0,Math.min(buffer.length,a.size-offset),offset);
   if(!bytesRead)throw Error('Toolkit file truncated.');
   const chunk=buffer.subarray(0,bytesRead);h.update(chunk);
   if(collect)chunks.push(Buffer.from(chunk));offset+=bytesRead;
  }
  if(!stable(a,await fd.stat())||!stable(a,await plain(p,false)))throw Error('Toolkit file changed.');
  return {size:offset,sha256:h.digest('hex'),...(collect?{raw:Buffer.concat(chunks)}:{})};
 }finally{await fd.close();}
}
async function scan(root){
 const records=[],seen=new Set();let total=0;
 async function walk(folder,base=''){
  const before=await plain(folder,true),names=(await readdir(folder)).sort();
  for(const name of names){
   component(name);
   const relative=base?base+'/'+name:name;
   if(seen.has(relative.toLowerCase())||records.length>=maxEntries)throw Error('Duplicate or excessive toolkit inventory.');
   seen.add(relative.toLowerCase());
   const p=join(folder,name),st=await lstat(p);
   if(st.isDirectory()&&!st.isSymbolicLink()){
    records.push({path:relative,type:'directory'});
    await walk(p,relative);
   }else{
    const f=await file(p,maxBytes-total);
    total+=f.size;
    records.push({path:relative,type:'file',size:f.size,sha256:f.sha256});
   }
  }
  if(!stable(before,await plain(folder,true))||JSON.stringify(names)!==JSON.stringify((await readdir(folder)).sort()))throw Error('Toolkit directory changed during scan.');
 }
 await walk(root);
 records.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 return records;
}
function encoded(record){
 const raw=Buffer.from(JSON.stringify(record)+'\n');
 if(raw.length>maxManifest)throw Error('Toolkit manifest exceeds limit.');
 return raw;
}
// Publisher-side inventory creation is not release approval. Sign the output
// separately only after verifying the exact CI artifact and build provenance.
export async function createToolkitInventory(root,identity){
 const approved=releaseIdentity(identity);
 await plain(root,true);
 const entries=await scan(root),files=new Map(entries.filter(e=>e.type==='file').map(e=>[e.path,e]));
 if(required.some(n=>!files.has(n)||files.get(n).size<1))throw Error('Required toolkit execution inventory missing.');
 const packageFile=await file(join(root,'package.json'),65536,true);
 if(packageFile.sha256!==files.get('package.json').sha256||JSON.parse(packageFile.raw.toString('utf8')).version!==approved.version)throw Error('Toolkit package identity mismatch.');
 return encoded({schema:1,kind,platform:'windows',...approved,entries,...flags});
}
// The manifest and signature must be supplied from outside the executable
// tree. Only this trusted verifier may read the candidate files.
export async function verifySignedToolkitInventory(root,{manifest,signature,publicKey,expectedKeyDigest,identity}={}){
 const approved=releaseIdentity(identity);
 if(!Buffer.isBuffer(manifest)||manifest.length<1||manifest.length>maxManifest||!Buffer.isBuffer(signature)||signature.length<1||signature.length>16384||!Buffer.isBuffer(publicKey)||publicKey.length<1||publicKey.length>65536||!hex(expectedKeyDigest)||sha(publicKey)!==expectedKeyDigest)throw Error('Pinned toolkit publisher trust required.');
 // Own snapshots: caller mutation while scanning cannot change the proof.
 const raw=Buffer.from(manifest),sig=Buffer.from(signature),keyBytes=Buffer.from(publicKey);
 if(sha(keyBytes)!==expectedKeyDigest)throw Error('Toolkit key changed.');
 const key=createPublicKey(keyBytes);
 if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength??0)<2048||!verify('sha256',raw,key,sig))throw Error('Toolkit publisher signature invalid.');
 const claimed=JSON.parse(raw.toString('utf8'));
 if(claimed?.schema!==1||claimed.kind!==kind||claimed.platform!=='windows'||Object.keys(approved).some(k=>claimed[k]!==approved[k])||Object.keys(flags).some(k=>claimed[k]!==false))throw Error('Signed toolkit release binding mismatch.');
 const observed=await createToolkitInventory(root,approved);
 if(!observed.equals(raw))throw Error('Signed toolkit execution inventory differs.');
 return Object.freeze({schema:1,kind:'windows-maintenance-toolkit-publisher-review',...approved,inventoryDigest:sha(raw),trustDigest:expectedKeyDigest,signatureVerified:true,completeInventoryMatched:true,...flags});
}
