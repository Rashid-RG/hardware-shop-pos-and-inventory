// Narrow pre-shutdown cancellation. Never clears stopped/partial/selected
// transactions, never modifies PostgreSQL, never grants activation.
import {lstat,realpath,readdir,open,rename} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {assertNoPendingBackupOperation} from './installed-coordinator-preflight.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
async function directory(p){if(!isAbsolute(p)||!same(await realpath(p),p)||!(await lstat(p)).isDirectory())throw Error('Invalid cancellation directory.');}
async function snapshot(p){
 const st=await lstat(p);if(!st.isFile()||st.size<1||st.size>65536||!same(await realpath(p),p))throw Error('Invalid cancellation evidence.');
 const f=await open(p,'r');try{
  const raw=await f.readFile();if(raw.length!==st.size||[await f.stat(),await lstat(p)].some(s=>['dev','ino','size','mtimeMs','ctimeMs'].some(k=>s[k]!==st[k])))throw Error('Cancellation evidence changed.');
  return {raw,digest:hash(raw),value:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};
 }finally{await f.close();}
}
const allowedControl=n=>['database-binding.json','instance.json','installed-update-pending.json'].includes(n)||/^(?:idle-projection|session-checkpoint|session-diagnostic)-[a-f0-9]{32}(?:-[a-z0-9-]+)?\.json$/.test(n);
const writerBlock=/^\.ars-(?:writer-|support-review)/i;
export function validatePreShutdownObservation({review,hold,saved,instance,running,ready,id}){
 if(review?.schema!==1||review.kind!=='installed-recovery-review'||review.state!=='preparation-interrupted'||review.phase!=='empty'||review.id!==id||review.activationAllowed!==false||review.recoveryAuthorized!==false||review.backupReceiptMatched!==false||review.migrationToolkitRequired!==true||review.previousVersion!=='1.0.12'||review.candidateVersion!=='1.0.19')throw Error('Only an unstarted scoped migration can be cancelled.');
 if(hold?.schema!==1||hold.kind!=='installed-update-pending'||hold.id!==id||hold.activationAllowed!==false||saved?.schema!==1||saved.id!==id||saved.activationAllowed!==false||saved.previous?.version!=='1.0.12'||saved.candidate?.version!=='1.0.19'||hold.previous!==saved.previous.digest||hold.candidate!==saved.candidate.digest||review.binding?.previous?.digest!==hold.previous||review.binding?.candidate?.digest!==hold.candidate)throw Error('Cancellation transaction binding differs.');
 if(instance?.schema!==1||!same(instance.project,saved.previous.project)||running?.schema!==1||!same(running.project,instance.project)||running.pid!==instance.pid||!Number.isSafeInteger(instance.pid)||instance.pid<1||running.startedUtc!==instance.startedUtc||!hex(running.instanceDigest)||ready?.ok!==true||ready.status!=='ready'||ready.database!=='reachable'||ready.operationalReady!==true||ready.businessTrafficAllowed!==true||ready.buildVersion!=='1.0.12'||ready.processId!==instance.pid)throw Error('Original live POS not verified.');
 return true;
}
export async function cancelScopedPreShutdown({loc,id,review,assertMutex,verifyDatabase,observeRunning,observeReady,confirmation}){
 if(loc?.platform!=='win32'||!/^[a-f0-9]{32}$/.test(id||'')||confirmation!=='CANCEL VERIFIED PRE-SHUTDOWN MIGRATION'||![assertMutex,verifyDatabase,observeRunning,observeReady].every(f=>typeof f==='function'))throw Error('Exact scoped cancellation required.');
 const folder=join(loc.state,'installed-update-recovery',id),journal=join(folder,'journal'),holdPath=join(loc.control,'installed-update-pending.json'),savedPath=join(folder,'orchestration.json'),instancePath=join(loc.control,'instance.json'),receipt=join(folder,'pre-shutdown-cancellation.json'),archived=join(folder,'cancelled-before-shutdown.hold.json');
 const inventory=async()=>{
  if(await assertMutex()!==true)throw Error('Cancellation mutex unavailable.');
  for(const p of [loc.state,loc.control,loc.runtime,join(loc.state,'installed-update-recovery'),folder,journal])await directory(p);
  if((await readdir(journal)).length)throw Error('Nonempty journal requires normal recovery.');
  if((await readdir(folder)).some(n=>!['orchestration.json','journal','pre-shutdown-cancellation.json'].includes(n)))throw Error('Later transaction evidence requires normal recovery.');
  if((await readdir(loc.control)).some(n=>!allowedControl(n)))throw Error('Additional maintenance evidence requires review.');
  if((await readdir(loc.runtime)).some(n=>writerBlock.test(n)))throw Error('Writer recovery evidence blocks cancellation.');
  await assertNoPendingBackupOperation(loc);
  const hold=await snapshot(holdPath),saved=await snapshot(savedPath),instance=await snapshot(instancePath);
  const running=await observeRunning(),ready=await observeReady();
  validatePreShutdownObservation({review,hold:hold.value,saved:saved.value,instance:instance.value,running,ready,id});
  if(running.instanceDigest!==instance.digest||review.binding.holdDigest!==hold.digest)throw Error('Live evidence differs from authenticated review.');
  return {holdDigest:hold.digest,savedDigest:saved.digest,instanceDigest:instance.digest,pid:instance.value.pid,startedUtc:instance.value.startedUtc};
 };
 const before=await inventory();
 if(await verifyDatabase()!==true)throw Error('Registered database not verified.');
 const evidence={schema:1,kind:'scoped-pre-shutdown-cancellation',id,...before,activationAllowed:false,databaseModified:false,shutdownRequested:false};
 let file;try{file=await open(receipt,'wx',0o600);}catch(e){if(e.code!=='EEXIST')throw e;}
 if(file){try{await file.writeFile(JSON.stringify(evidence)+'\n');await file.sync();}finally{await file.close();}}
 if(!eq((await snapshot(receipt)).value,evidence))throw Error('Prior cancellation receipt differs.');
 if(!eq(await inventory(),before)||await assertMutex()!==true)throw Error('Cancellation evidence changed.');
 // Atomic same-volume move under native mutex: original bytes are retained.
 // No new startup authority is published; ordinary launcher rules still apply.
 await rename(holdPath,archived);
 if((await snapshot(archived)).digest!==before.holdDigest)throw Error('Archived hold differs.');
 return {schema:1,id,cancelled:true,previousVersion:'1.0.12',databaseModified:false,activationAllowed:false};
}
