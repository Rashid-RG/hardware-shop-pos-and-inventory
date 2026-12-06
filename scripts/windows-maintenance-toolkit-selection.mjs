// Internal migration selection transaction, NOT a live launcher resolver.
// The pointer contains digests, never executable paths or launch authority.
// The caller must own the native maintenance mutex and independently review
// both toolkits and registration. The live toolkit is not replaced here.
import {open,lstat,realpath,rename} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {openToolkitMigrationJournal,reviewToolkitMigration} from './windows-maintenance-toolkit-journal.mjs';
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const keys=['id','originalDigest','candidateDigest','registrationDigest','installationIdentityDigest','databaseBindingDigest','trustDigest','reviewDigest'];
const flags={executionAllowed:false,migrationAllowed:false,activationAllowed:false,startupAllowed:false};
const equal=(a,b)=>keys.every(k=>a?.[k]===b?.[k]);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
async function directory(p){
 if(!isAbsolute(p)||!samePath(resolve(p),p)||!samePath(await realpath(p),p))throw Error('Invalid toolkit transaction directory.');
 const st=await lstat(p,{bigint:true});
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('Invalid toolkit transaction directory.');
 return {dev:st.dev,ino:st.ino,birthtimeNs:st.birthtimeNs};
}
async function read(p){
 const a=await lstat(p);
 if(!a.isFile()||a.isSymbolicLink()||a.nlink!==1||a.size<1||a.size>8192||!samePath(await realpath(p),p))throw Error('Invalid toolkit selection evidence.');
 const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(a,await fd.stat()))throw Error('Toolkit selection evidence replaced.');
  const raw=await fd.readFile();
  if(raw.length!==a.size||!stable(a,await fd.stat())||!stable(a,await lstat(p))||!samePath(await realpath(p),p))throw Error('Toolkit selection evidence changed.');
  return {raw,value:JSON.parse(raw.toString('utf8'))};
 }finally{await fd.close();}
}
const bytes=v=>Buffer.from(JSON.stringify(v)+'\n');
async function flushDir(root){
 if(process.platform!=='win32'){const fd=await open(root,'r');try{await fd.sync();}finally{await fd.close();}}
}
async function writeNew(p,v,root){
 const fd=await open(p,'wx',0o600);
 try{await fd.writeFile(bytes(v));await fd.sync();}finally{await fd.close();}
 await flushDir(root);
}
async function retain(p,v,root){
 try{await writeNew(p,v,root);}catch(e){if(e.code!=='EEXIST')throw e;}
 if(!(await read(p)).raw.equals(bytes(v)))throw Error('Retained toolkit selection intent differs.');
}
const pointer=(j,role)=>({schema:1,kind:'windows-maintenance-toolkit-observed-selection',id:j.id,role,digest:role==='original'?j.originalDigest:j.candidateDigest,...flags});
export async function openToolkitSelectionTransaction(root,{assertProtected,verifyInventory}={}){
 if(typeof assertProtected!=='function'||typeof verifyInventory!=='function')throw Error('Independent protected toolkit review required.');
 const identity=await directory(root),path=join(root,'toolkit-selection.json');
 const check=async()=>{
  if(await assertProtected()!==true)throw Error('Toolkit selection protection unavailable.');
  const current=await directory(root);
  if(Object.keys(identity).some(k=>identity[k]!==current[k]))throw Error('Toolkit transaction directory changed.');
 };
 const journal=await openToolkitMigrationJournal(join(root,'journal'),async()=>{await check();return true;});
 async function verified(j){
  await check();
  const observed=await verifyInventory(j);
  if(!equal(j,observed)||observed.registrationMatched!==true||observed.originalVerified!==true||observed.candidateVerified!==true)throw Error('Toolkit inventory or registration differs.');
  await check();
 }
 async function current(expected){
  const j=await journal.read();
  if(expected&&(!equal(j,expected)||j.sequence!==expected.sequence||j.revision!==expected.revision||j.phase!==expected.phase))throw Error('Stale toolkit selection revision.');
  return j;
 }
 async function selected(j){
  const {raw,value:v}=await read(path);
  if(!['original','candidate'].includes(v?.role)||!raw.equals(bytes(pointer(j,v.role))))throw Error('Toolkit selection evidence differs.');
  return v.role;
 }
 async function observe(){
  const j=await current();await verified(j);
  const selection=await selected(j);await current(j);await check();
  return Object.freeze({journal:j,selection,...reviewToolkitMigration({journal:j,original:j.originalDigest,candidate:j.candidateDigest,selection,registrationMatched:true})});
 }
 async function replace(j,from,to){
  if(!hex(j.revision)||from===to||!((j.phase==='switching'&&from==='original'&&to==='candidate')||(j.phase==='rollback-required'&&from==='candidate'&&to==='original')))throw Error('Invalid toolkit selection transition.');
  const validate=async()=>{await current(j);await verified(j);if(await selected(j)!==from)throw Error('Toolkit selection changed.');await check();};
  await validate();
  const intent={schema:1,kind:'windows-maintenance-toolkit-selection-intent',id:j.id,revision:j.revision,from,to,fromDigest:pointer(j,from).digest,toDigest:pointer(j,to).digest,...flags};
  await retain(join(root,'intent-'+j.revision+'.json'),intent,root);
  // Same-directory rename changes only the transaction observation pointer.
  // Original and replacement files are retained. A failed rename leaves
  // the exact intent and pending file for a subsequent protected review.
  const temporary=join(root,'pending-'+j.revision+'.json');
  await retain(temporary,pointer(j,to),root);
  await validate();
  if(!(await read(temporary)).raw.equals(bytes(pointer(j,to))))throw Error('Pending selection changed.');
  await check();await rename(temporary,path);await flushDir(root);
  await current(j);await verified(j);
  if(await selected(j)!==to)throw Error('Toolkit selection replacement unverified.');
 }
 return Object.freeze({
  observe,
  async initialize(expected,confirmation){
   if(confirmation!=='PREPARE VERIFIED TOOLKIT SELECTION')throw Error('Explicit toolkit selection preparation required.');
   await verified(expected);
   const j=await journal.initialize(expected,'PREPARE VERIFIED TOOLKIT JOURNAL');
   await verified(j);await writeNew(path,pointer(j,'original'),root);
   return observe();
  },
  async selectCandidate(confirmation){
   if(confirmation!=='RECORD VERIFIED CANDIDATE SELECTION')throw Error('Explicit toolkit selection required.');
   let {journal:j,selection}=await observe();
   if(j.phase==='prepared'&&selection==='original')j=await journal.advance(j,'switching');
   else if(j.phase!=='switching')throw Error('Toolkit selection is not in a switchable phase.');
   if(await selected(j)==='original')await replace(j,'original','candidate');
   // Resume after the pointer rename but before journal advancement.
   await current(j);await verified(j);
   if(await selected(j)!=='candidate')throw Error('Candidate selection unverified.');
   await journal.advance(j,'candidate-selected');return observe();
  },
  async commit(confirmation){
   if(confirmation!=='RECORD VERIFIED TOOLKIT COMMIT')throw Error('Explicit toolkit observation commit required.');
   const {journal:j,selection}=await observe();
   if(j.phase!=='candidate-selected'||selection!=='candidate')throw Error('Candidate selection must be reviewed before commit.');
   await verified(j);await current(j);
   if(await selected(j)!=='candidate')throw Error('Candidate selection changed.');
   await journal.advance(j,'committed');return observe();
  },
  async rollback(confirmation){
   if(confirmation!=='RECORD VERIFIED TOOLKIT ROLLBACK')throw Error('Explicit toolkit rollback required.');
   let {journal:j,selection}=await observe();
   if(['prepared','switching','candidate-selected'].includes(j.phase)){
    if((j.phase==='prepared'&&selection!=='original')||(j.phase==='candidate-selected'&&selection!=='candidate'))throw Error('Invalid toolkit rollback evidence.');
    j=await journal.advance(j,'rollback-required');
   }else if(j.phase!=='rollback-required')throw Error('Toolkit rollback is not permitted in this phase.');
   if(await selected(j)==='candidate')await replace(j,'candidate','original');
   await current(j);await verified(j);
   if(await selected(j)!=='original')throw Error('Original selection unverified.');
   await journal.advance(j,'rolled-back');return observe();
  }
 });
}
