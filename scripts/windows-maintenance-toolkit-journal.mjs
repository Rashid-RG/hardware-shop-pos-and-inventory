// Independent maintenance-toolkit transaction evidence. The native owner
// must establish exclusive maintenance scope and independently verify both
// toolkits. This journal never selects, launches, or authorizes a toolkit.
import {open,lstat,realpath,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=b=>createHash('sha256').update(b).digest('hex');
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const keys=['id','originalDigest','candidateDigest','registrationDigest','installationIdentityDigest','databaseBindingDigest','trustDigest','reviewDigest'];
const valid=b=>b?.schema===1&&typeof b.id==='string'&&/^[a-f0-9]{32}$/.test(b.id)&&keys.slice(1).every(k=>hex(b[k]))&&b.originalDigest!==b.candidateDigest;
const binding=b=>Object.fromEntries(keys.map(k=>[k,b[k]]));
const same=(a,b)=>valid(a)&&valid(b)&&keys.every(k=>a[k]===b[k]);
const transitions=Object.freeze({
 prepared:['switching','rollback-required'],
 switching:['candidate-selected','rollback-required'],
 'candidate-selected':['committed','rollback-required'],
 'rollback-required':['rolled-back'],
 committed:[],
 'rolled-back':[]
});
const flags={executionAllowed:false,migrationAllowed:false,activationAllowed:false,startupAllowed:false};
const kind='windows-maintenance-toolkit-journal';
const filename=n=>'toolkit-stage-'+String(n).padStart(4,'0')+'.json';
const max=16;
async function directory(p){
 if(!isAbsolute(p)||!samePath(resolve(p),p)||!samePath(await realpath(p),p))throw Error('Invalid toolkit journal directory.');
 const st=await lstat(p,{bigint:true});
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('Invalid toolkit journal directory.');
 return {dev:st.dev,ino:st.ino,birthtimeNs:st.birthtimeNs};
}
async function snapshot(p){
 const a=await lstat(p);
 if(!a.isFile()||a.isSymbolicLink()||a.nlink!==1||a.size<1||a.size>8192||!samePath(await realpath(p),p))throw Error('Invalid toolkit journal member.');
 const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(a,await fd.stat()))throw Error('Toolkit journal member replaced.');
  const raw=await fd.readFile();
  if(raw.length!==a.size||!stable(a,await fd.stat())||!stable(a,await lstat(p))||!samePath(await realpath(p),p))throw Error('Toolkit journal member changed.');
  return {value:JSON.parse(raw.toString('utf8')),digest:hash(raw)};
 }finally{await fd.close();}
}
async function inventory(root){
 const entries=(await readdir(root)).sort();
 if(entries.length>max||entries.some((n,i)=>n!==filename(i+1)))throw Error('Unexpected or incomplete toolkit journal inventory.');
 return entries;
}
async function inspect(root){
 const entries=await inventory(root);
 if(!entries.length)throw Error('Toolkit journal absent.');
 let initial,phase,revision='';
 for(let i=0;i<entries.length;i++){
  const {value:r,digest}=await snapshot(join(root,entries[i]));
  if(!valid(r)||r.kind!==kind||r.sequence!==i+1||r.previousRevision!==revision||Object.keys(flags).some(k=>r[k]!==false)||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt)))throw Error('Invalid toolkit journal chain.');
  if(i===0){if(r.phase!=='prepared')throw Error('Invalid toolkit journal start.');initial=r;}
  else if(!same(initial,r)||!transitions[phase]?.includes(r.phase))throw Error('Invalid toolkit journal transition.');
  phase=r.phase;revision=digest;
 }
 if(JSON.stringify(entries)!==JSON.stringify(await inventory(root)))throw Error('Toolkit journal inventory changed.');
 return Object.freeze({schema:1,...binding(initial),phase,revision,sequence:entries.length,...flags});
}
async function retain(root,record){
 const fd=await open(join(root,filename(record.sequence)),'wx',0o600);
 try{await fd.writeFile(JSON.stringify(record)+'\n');await fd.sync();}finally{await fd.close();}
 if(process.platform!=='win32'){const dir=await open(root,'r');try{await dir.sync();}finally{await dir.close();}}
}
// The directory must already exist in trusted transaction storage. No
// selection pointer or active original installation is changed here.
export async function openToolkitMigrationJournal(root,assertProtected){
 if(typeof assertProtected!=='function')throw Error('Protected toolkit scope required.');
 const identity=await directory(root);
 const check=async()=>{
  if(await assertProtected()!==true)throw Error('Toolkit journal protection unavailable.');
  const actual=await directory(root);
  if(Object.keys(identity).some(k=>identity[k]!==actual[k]))throw Error('Toolkit journal directory changed.');
 };
 const read=async()=>{await check();const result=await inspect(root);await check();return result;};
 return Object.freeze({
  read,
  async initialize(expected,confirmation){
   if(confirmation!=='PREPARE VERIFIED TOOLKIT JOURNAL'||!valid(expected))throw Error('Explicit verified toolkit journal preparation required.');
   await check();if((await inventory(root)).length)throw Error('Toolkit journal already exists.');
   await retain(root,{schema:1,kind,...binding(expected),phase:'prepared',sequence:1,previousRevision:'',createdAt:new Date().toISOString(),...flags});
   const result=await read();
   if(!same(result,expected)||result.phase!=='prepared'||result.sequence!==1)throw Error('Toolkit journal initialization unverified.');
   return result;
  },
  async advance(before,nextPhase){
   const current=await read();
   if(!same(before,current)||before.revision!==current.revision||before.sequence!==current.sequence||before.phase!==current.phase||!transitions[current.phase]?.includes(nextPhase)||current.sequence>=max)throw Error('Stale or invalid toolkit journal advancement.');
   await check();const again=await inspect(root);
   if(again.revision!==current.revision||again.sequence!==current.sequence)throw Error('Toolkit journal changed.');
   await check();await retain(root,{schema:1,kind,...binding(current),phase:nextPhase,sequence:current.sequence+1,previousRevision:current.revision,createdAt:new Date().toISOString(),...flags});
   const result=await read();
   if(!same(result,current)||result.phase!==nextPhase||result.sequence!==current.sequence+1)throw Error('Toolkit journal advancement unverified.');
   return result;
  }
 });
}
// Pure recovery classification of independently verified inventory.
// Neither a matching pointer nor a terminal journal grants execution.
// Missing/corrupt old or new toolkit evidence must never trigger fallback.
export function reviewToolkitMigration({journal,original,candidate,selection,registrationMatched}={}){
 const result=action=>Object.freeze({action,...flags});
 if(!valid(journal)||!Object.hasOwn(transitions,journal.phase)||!hex(journal.revision)||!Number.isSafeInteger(journal.sequence)||journal.sequence<1||journal.sequence>max||Object.keys(flags).some(k=>journal[k]!==false)||registrationMatched!==true||original!==journal.originalDigest||candidate!==journal.candidateDigest||!['original','candidate','absent'].includes(selection))return result('manual-review');
 if(journal.phase==='prepared'&&selection==='original')return result('review-before-switch');
 if(journal.phase==='switching'&&selection==='original')return result('review-original-retained');
 if(journal.phase==='switching'&&selection==='candidate')return result('review-candidate-selection');
 if(journal.phase==='candidate-selected'&&selection==='candidate')return result('review-before-commit');
 if(journal.phase==='rollback-required'&&selection==='candidate')return result('review-rollback');
 if(journal.phase==='rollback-required'&&selection==='original')return result('review-restored-original');
 if(journal.phase==='committed'&&selection==='candidate')return result('review-committed-toolkit');
 if(journal.phase==='rolled-back'&&selection==='original')return result('review-rolled-back-toolkit');
 return result('manual-review');
}
