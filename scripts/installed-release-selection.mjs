// Managed release selection for the protected installed coordinator.
// Windows uses an atomic JSON pointer; Mint switches the registered symlink.
// This does not remove maintenance evidence or authorize ordinary startup.
import {open,lstat,realpath,readlink,symlink,rename,link} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,isAbsolute,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openInstalledUpdateJournal} from './installed-update-journal.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const idOk=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const versionOk=v=>typeof v==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(v);
const fields=['project','version','digest','serverDigest'];
const equivalent=(a,b)=>!!a&&!!b&&samePath(a.project,b.project)&&fields.slice(1).every(k=>a[k]===b[k]);
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
async function plain(p,dir){
 if(typeof p!=='string'||!isAbsolute(p)||!samePath(resolve(p),p)||!samePath(await realpath(p),p))throw Error('Invalid managed release path.');
 const s=await lstat(p);if(dir?!s.isDirectory():!s.isFile())throw Error('Invalid managed release path type.');return s;
}
async function readRecord(p){
 const before=await plain(p,false);
 if(before.size<1||before.size>65536)throw Error('Invalid release selection record size.');
 const fd=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  if(!stable(before,await fd.stat()))throw Error('Release selection record replaced.');
  const raw=await fd.readFile();
  if(raw.length!==before.size||!stable(before,await fd.stat())||!stable(before,await plain(p,false)))throw Error('Release selection record changed.');
  return {raw,value:JSON.parse(raw.toString('utf8'))};
 }finally{await fd.close();}
}
async function syncDir(p){if(process.platform!=='win32'){const fd=await open(p,'r');try{await fd.sync();}finally{await fd.close();}}}
async function writeNew(p,value){
 const file=await open(p,'wx',0o600);
 try{await file.writeFile(JSON.stringify(value)+'\n');await file.sync();}finally{await file.close();}
 await syncDir(dirname(p));
}
function descriptor(r){
 if(!r||!isAbsolute(r.project||'')||!versionOk(r.version)||!hex(r.digest)||!hex(r.serverDigest))throw Error('Invalid release descriptor.');
 return Object.freeze(Object.fromEntries(fields.map(k=>[k,r[k]])));
}
const pointerRecord=r=>({schema:1,kind:'installed-release-pointer',...descriptor(r),activationAllowed:false});
export async function readWindowsInstalledSelection(loc){
 if(loc.platform!=='win32')throw Error('Windows installed selection required.');
 await plain(loc.control,true);
 const {value:v}=await readRecord(join(loc.control,'installed-selected-release.json'));
 if(v.schema!==1||v.kind!=='installed-release-pointer'||v.activationAllowed!==false||Object.keys(v).length!==7)throw Error('Invalid Windows installed selection.');
 return descriptor(v);
}
async function mintProject(loc){
 const pointer=join(loc.state,'project');
 if(!(await lstat(pointer)).isSymbolicLink())throw Error('Managed Mint release link required.');
 const target=await realpath(pointer);
 await plain(target,true);return target;
}
export async function assertInstalledSelection(loc,release){
 const wanted=descriptor(release);
 if(loc.platform==='win32'){
  if(!equivalent(await readWindowsInstalledSelection(loc),wanted))throw Error('Selected Windows release mismatch.');
 }else if(loc.platform==='linux'){
  if(!samePath(await mintProject(loc),wanted.project))throw Error('Selected Mint release mismatch.');
 }else throw Error('Unsupported installed release platform.');
 return true;
}
export async function createInstalledReleaseSelection({loc,intent,previous,candidate,archiveRoot,scope,assertMutex,assertStopped,verifyRelease,initialize=false}={}){
 if(!['win32','linux'].includes(loc?.platform)||!idOk(intent?.id)||!hex(intent.previous)||!hex(intent.candidate)||intent.previous===intent.candidate||![assertMutex,assertStopped,verifyRelease].every(f=>typeof f==='function')||typeof scope?.assertActive!=='function'||!scope.signal)throw Error('Protected installed release selection required.');
 const old=descriptor(previous),next=descriptor(candidate);
 if(old.digest!==intent.previous||next.digest!==intent.candidate||samePath(old.project,next.project)||old.version===next.version||!samePath(next.project,join(loc.state,loc.platform==='win32'?'prepared-releases':'staged-releases',next.version))||!samePath(archiveRoot,join(loc.state,'installed-update-recovery',intent.id)))throw Error('Managed release binding mismatch.');
 const check=async()=>{if(scope.signal.aborted||await assertMutex()!==true||await scope.assertActive()!==true||scope.signal.aborted)throw Error('Release selection protection lost.');return true;};
 await check();for(const p of [loc.state,loc.control,archiveRoot,old.project,next.project])await plain(p,true);
 const bindingPath=join(archiveRoot,'release-binding.json'),binding={schema:1,kind:'installed-release-binding',id:intent.id,previous:old,candidate:next,activationAllowed:false};
 const assertBinding=async()=>{
  const {value:v}=await readRecord(bindingPath);
  if(v.schema!==1||v.kind!==binding.kind||v.id!==intent.id||v.activationAllowed!==false||!equivalent(v.previous,old)||!equivalent(v.candidate,next))throw Error('Retained release binding changed.');
 };
 if(initialize){
  if(await assertStopped()!==true||await verifyRelease(old)!==true||await verifyRelease(next)!==true)throw Error('Verified stopped release pair required.');
  await check();
  if(loc.platform==='win32'){
   const pointer=join(loc.control,'installed-selected-release.json');
   try{await assertInstalledSelection(loc,old);}
   catch(error){
    if(error.code!=='ENOENT')throw error;
    // Exclusive creation, never overwrite an already registered release.
    await writeNew(pointer,pointerRecord(old));
   }
  }else await assertInstalledSelection(loc,old);
  await check();
  try{await writeNew(bindingPath,binding);}
  catch(error){if(error.code!=='EEXIST')throw error;await assertBinding();}
 }
 await assertBinding();
 const resolveRelease=digest=>{
  if(digest===old.digest)return old;
  if(digest===next.digest)return next;
  throw Error('Unknown installed release digest.');
 };
 const selectedDigest=async()=>{
  // Read-only selection observation is also used by the non-reentrant
  // terminal writer verifier, which independently checks the gate.
  await assertBinding();
  if(loc.platform==='win32'){
   const r=await readWindowsInstalledSelection(loc);
   if(equivalent(r,old))return old.digest;if(equivalent(r,next))return next.digest;
  }else{
   const target=await mintProject(loc);
   if(samePath(target,old.project))return old.digest;if(samePath(target,next.project))return next.digest;
  }
  throw Error('Unknown active installed release.');
 };
 await selectedDigest();
 const store=await openInstalledUpdateJournal(join(archiveRoot,'journal'),check);
 return Object.freeze({
  selectedDigest,
  resolveRelease,
  async selectRelease(from,to,journal){
   const target=resolveRelease(to);
   if(from===to||!((journal?.phase==='switching'&&from===old.digest&&to===next.digest)||(journal?.phase==='rollback-required'&&from===next.digest&&to===old.digest)))throw Error('Invalid protected release selection transition.');
   const validate=async()=>{
    await check();await assertBinding();
    const actual=await store.readJournal();
    if(actual.id!==intent.id||actual.previous!==old.digest||actual.candidate!==next.digest||actual.phase!==journal.phase||actual.revision!==journal.revision||actual.sequence!==journal.sequence||actual.backup!==journal.backup)throw Error('Release selection journal changed.');
    if(await assertStopped()!==true||await verifyRelease(resolveRelease(from))!==true||await verifyRelease(target)!==true||await selectedDigest()!==from)throw Error('Stopped release selection evidence changed.');
    await check();
   };
   await validate();
   const stage=join(archiveRoot,'pointer-'+String(journal.sequence).padStart(4,'0')+'.json');
   const intentRecord={schema:1,kind:'installed-release-selection-intent',id:intent.id,revision:journal.revision,from,to,activationAllowed:false};
   // A crash after flushing intent but before rename may leave an exact
   // record for this revision. Reuse only identical bytes, never overwrite.
   try{await writeNew(stage,intentRecord);}
   catch(error){
    if(error.code!=='EEXIST')throw error;
    const retained=await readRecord(stage);
    if(!retained.raw.equals(Buffer.from(JSON.stringify(intentRecord)+'\n')))throw Error('Retained selection intent differs.');
   }
   await validate();
   if(loc.platform==='linux'){
    const pointer=join(loc.state,'project'),temporary=join(loc.state,'.installed-project-'+randomUUID());
    await symlink(target.project,temporary,'dir');
    await check();if(await selectedDigest()!==from||await assertStopped()!==true)throw Error('Mint pointer changed before replacement.');
    await rename(temporary,pointer);await syncDir(loc.state);
   }else{
    const pointer=join(loc.control,'installed-selected-release.json'),temporary=join(loc.control,'.installed-selection-'+randomUUID()+'.json');
    await writeNew(temporary,pointerRecord(target));
    await check();if(await selectedDigest()!==from||await assertStopped()!==true)throw Error('Windows pointer changed before replacement.');
    // Node's native rename replaces a regular file atomically on the same
    // volume. A separate immutable intent survives an interrupted rename.
    await rename(temporary,pointer);
   }
   await check();if(await selectedDigest()!==to||await assertStopped()!==true)throw Error('Protected release selection not verified.');
   return true;
  }
 });
}
