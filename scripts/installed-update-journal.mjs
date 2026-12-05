// Persistent coordinator evidence in a dedicated recovery archive.
// The calling platform owns the maintenance hold and exclusive update mutex.
// This module never clears a hold, starts a process or authorizes activation.
import {open,lstat,realpath,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const names=['id','previous','candidate','backup'];
const valid=r=>r?.schema===1&&typeof r.id==='string'&&/^[a-f0-9]{32}$/.test(r.id)&&[r.previous,r.candidate,r.backup].every(hex)&&r.previous!==r.candidate;
const same=(a,b)=>valid(a)&&valid(b)&&names.every(k=>a[k]===b[k]);
const transitions={
 prepared:['switching','rollback-required','manual-recovery-required'],
 switching:['candidate-selected','rollback-required','manual-recovery-required'],
 'candidate-selected':['candidate-ready','rollback-required','manual-recovery-required'],
 'candidate-ready':['committing','rollback-required','manual-recovery-required'],
 'rollback-required':['rollback-required','previous-selected','manual-recovery-required'],
 'previous-selected':['previous-ready','rollback-required','manual-recovery-required'],
 'previous-ready':['committing','rollback-required','manual-recovery-required'],
 committing:['completed','rolled-back','manual-recovery-required'],
 completed:[],'rolled-back':[],'manual-recovery-required':[]
};
const filename=n=>'update-stage-'+String(n).padStart(4,'0')+'.json';
const MAX=128;
function allowed(from,to,prior){
 if(!transitions[from]?.includes(to))return false;
 if(from==='committing'&&to==='completed')return prior==='candidate-ready';
 if(from==='committing'&&to==='rolled-back')return prior==='previous-ready';
 return true;
}
async function directory(path){
 const root=resolve(path),actual=await realpath(root),stat=await lstat(root,{bigint:true});
 if(!stat.isDirectory()||(process.platform==='win32'?actual.toLowerCase()!==root.toLowerCase():actual!==root))throw Error('Invalid update journal directory.');
 return Object.freeze({root,dev:stat.dev,ino:stat.ino,birthtimeNs:stat.birthtimeNs});
}
async function snapshot(path){
 const before=await lstat(path);
 if(!before.isFile()||before.size<1||before.size>8192)throw Error('Invalid update journal file.');
 const file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const s=await file.stat();
  if(!s.isFile()||s.size!==before.size||s.ino!==before.ino||s.dev!==before.dev)throw Error('Journal file changed.');
  const bytes=Buffer.alloc(s.size);
  let offset=0;
  while(offset<bytes.length){const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);if(!bytesRead)throw Error('Incomplete update journal.');offset+=bytesRead;}
  const after=await file.stat();
  if(after.size!==s.size||after.mtimeMs!==s.mtimeMs||after.ctimeMs!==s.ctimeMs)throw Error('Journal changed during read.');
  const current=await lstat(path);
  if(!current.isFile()||current.ino!==s.ino||current.dev!==s.dev||current.size!==s.size||current.mtimeMs!==s.mtimeMs||current.ctimeMs!==s.ctimeMs)throw Error('Journal path changed.');
  return {record:JSON.parse(bytes.toString('utf8')),digest:hash(bytes)};
 }finally{await file.close();}
}
async function inventory(root){
 const entries=(await readdir(root)).sort();
 if(entries.length>MAX||entries.some((name,i)=>name!==filename(i+1)))throw Error('Unexpected or incomplete update journal inventory.');
 return entries;
}
async function inspect(root){
 const entries=await inventory(root);
 if(!entries.length)throw Error('Update journal absent.');
 let initial,previous='',phase='',prior='';
 for(let i=0;i<entries.length;i++){
  const {record:r,digest}=await snapshot(join(root,entries[i]));
  if(!valid(r)||r.sequence!==i+1||r.previousRevision!==previous||r.activationAllowed!==false||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt)))throw Error('Invalid update journal chain.');
  if(i===0){if(r.phase!=='prepared')throw Error('Invalid initial update journal.');initial=r;}
  else if(!same(initial,r)||!allowed(phase,r.phase,prior))throw Error('Invalid update journal transition.');
  prior=phase;phase=r.phase;previous=digest;
 }
 if(JSON.stringify(await inventory(root))!==JSON.stringify(entries))throw Error('Update journal inventory changed.');
 return Object.freeze({schema:1,...Object.fromEntries(names.map(k=>[k,initial[k]])),phase,revision:previous,sequence:entries.length,prior});
}
async function write(root,record){
 const file=await open(join(root,filename(record.sequence)),'wx',0o600);
 try{await file.writeFile(JSON.stringify(record)+'\n');await file.sync();}finally{await file.close();}
 if(process.platform!=='win32'){const dir=await open(root,'r');try{await dir.sync();}finally{await dir.close();}}
}
export async function openInstalledUpdateJournal(path,assertProtected){
 if(typeof assertProtected!=='function')throw Error('Protected journal scope required.');
 const identity=await directory(path),root=identity.root;
 const check=async()=>{
  if(await assertProtected()!==true)throw Error('Update journal protection unavailable.');
  const actual=await directory(root);
  if(['root','dev','ino','birthtimeNs'].some(k=>actual[k]!==identity[k]))throw Error('Update journal directory changed.');
 };
 const read=async()=>{await check();const state=await inspect(root);await check();return state;};
 return Object.freeze({
  readJournal:read,
  async initialize(binding,confirmation){
   if(confirmation!=='PREPARE VERIFIED UPDATE JOURNAL'||!valid(binding))throw Error('Explicit journal preparation required.');
   await check();
   if((await inventory(root)).length)throw Error('Update journal already exists.');
   await write(root,{schema:1,...Object.fromEntries(names.map(k=>[k,binding[k]])),phase:'prepared',sequence:1,previousRevision:'',createdAt:new Date().toISOString(),activationAllowed:false});
   return read();
  },
  async appendJournal(before,next){
   const current=await read();
   if(!same(current,before)||!same(current,next)||before.phase!==current.phase||before.revision!==current.revision||before.sequence!==current.sequence||!allowed(current.phase,next.phase,current.prior)||current.sequence>=MAX)throw Error('Stale or invalid update journal advancement.');
   await check();
   const again=await inspect(root);
   if(again.revision!==current.revision||again.sequence!==current.sequence)throw Error('Update journal changed before advancement.');
   await check();
   await write(root,{schema:1,...Object.fromEntries(names.map(k=>[k,current[k]])),phase:next.phase,sequence:current.sequence+1,previousRevision:current.revision,createdAt:new Date().toISOString(),activationAllowed:false});
   const after=await read();
   if(after.sequence!==current.sequence+1||after.phase!==next.phase||!same(after,current))throw Error('Update journal advancement not verified.');
   return true;
  }
 });
}
