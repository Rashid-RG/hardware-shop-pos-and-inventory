// Copy only entries from an already signature-verified inventory, never execute.
// The caller must exclusively own the protected destination directory.
import {open,lstat,realpath,mkdir,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,isAbsolute,relative,sep} from 'node:path';
import {createHash} from 'node:crypto';
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs','nlink'].every(k=>a[k]===b[k]);
async function plain(p,dir){
 const st=await lstat(p);
 if(!isAbsolute(p)||!same(resolve(p),p)||!same(await realpath(p),p)||st.isSymbolicLink()||(dir?!st.isDirectory():!st.isFile()||st.nlink!==1))throw Error('Invalid toolkit copy path.');
 return st;
}
function parts(p){
 if(typeof p!=='string'||!p||p.split('/').some(n=>! /^[a-zA-Z0-9_.@+ -]+$/.test(n)||n==='.'||n==='..'||/[. ]$/.test(n)||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(n)))throw Error('Unsafe toolkit copy path.');
 return p.split('/');
}
export async function copyVerifiedToolkitTree(source,target,entries){
 await plain(source,true);await plain(target,true);
 const outside=(a,b)=>{const r=relative(a,b);return r==='..'||r.startsWith('..'+sep)||isAbsolute(r);};
 if(!outside(source,target)||!outside(target,source)||(await readdir(target)).length)throw Error('Fresh separate toolkit destination required.');
 if(!Array.isArray(entries)||!entries.length||entries.length>200000)throw Error('Invalid toolkit copy inventory.');
 const seen=new Set(),dirs=new Set(['']);let total=0;
 for(const e of entries){
  const p=parts(e.path),key=e.path.toLowerCase(),parent=p.slice(0,-1).join('/');
  if(seen.has(key)||!dirs.has(parent)||!['directory','file'].includes(e.type))throw Error('Invalid toolkit copy inventory order.');
  seen.add(key);
  if(e.type==='directory')dirs.add(e.path);
  else if(!Number.isSafeInteger(e.size)||e.size<0||! /^[a-f0-9]{64}$/.test(e.sha256)|| (total+=e.size)>2*1024**3)throw Error('Invalid toolkit copy file evidence.');
 }
 for(const e of entries){
  const p=parts(e.path),from=join(source,...p),to=join(target,...p);
  if(e.type==='directory'){await plain(from,true);await mkdir(to);await plain(to,true);continue;}
  const first=await plain(from,false);
  if(first.size!==e.size)throw Error('Toolkit copy source size differs.');
  const input=await open(from,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try{
   if(!stable(first,await input.stat()))throw Error('Toolkit copy source replaced.');
   const output=await open(to,'wx',0o600);
   try{
    const h=createHash('sha256'),buf=Buffer.allocUnsafe(1024*1024);let offset=0;
    while(offset<e.size){
     const {bytesRead}=await input.read(buf,0,Math.min(buf.length,e.size-offset),offset);
     if(!bytesRead)throw Error('Toolkit copy source truncated.');
     const chunk=buf.subarray(0,bytesRead);h.update(chunk);let written=0;
     while(written<bytesRead){const r=await output.write(chunk,written,bytesRead-written,offset+written);if(!r.bytesWritten)throw Error('Toolkit copy write failed.');written+=r.bytesWritten;}
     offset+=bytesRead;
    }
    if(h.digest('hex')!==e.sha256||!stable(first,await input.stat())||!stable(first,await plain(from,false)))throw Error('Toolkit copy source digest differs.');
    await output.sync();
   }finally{await output.close();}
  }finally{await input.close();}
 }
 return Object.freeze({copiedEntries:entries.length,executionAllowed:false,activationAllowed:false});
}
