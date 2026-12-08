// Operational publication filesystem primitive. The production entry is
// limited to the accepted registered local Windows runtime; fixture paths remain separate.
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {allowLiveIdleOperationalPublication} from './writer-loss-closure-policy.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const names=Object.freeze({marker:'.ars-writer-loss.json',hold:'.ars-writer-recovery-pending.json'});
const flags={startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false};
const other=['.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json','.ars-writer-loss-review.json','.ars-recovery-request.json','.ars-reconciliation-evidence.json','.ars-recovery-review-decision.json','.ars-authenticated-review.json'];
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
function plain(p,dir=false){
 const st=fs.lstatSync(p);
 if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p)||(dir?!st.isDirectory():!st.isFile()||st.nlink!==1))throw Error('Invalid publication path.');
 return st;
}
function read(p,max=98304){
 const before=plain(p);
 if(before.size<1||before.size>max)throw Error('Invalid publication evidence size.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 const match=s=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>before[k]===s[k]);
 try{
  if(!match(fs.fstatSync(fd)))throw Error('Publication evidence replaced.');
  const raw=fs.readFileSync(fd);
  if(raw.length!==before.size||!match(fs.fstatSync(fd))||!match(plain(p)))throw Error('Publication evidence changed.');
  return {raw,digest:hash(raw),record:JSON.parse(raw.toString('utf8'))};
 }finally{fs.closeSync(fd);}
}
function syncDir(p){if(process.platform!=='win32'){const fd=fs.openSync(p,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}
function retain(p,raw){
 const fd=fs.openSync(p,'wx',0o600);
 try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 syncDir(path.dirname(p));
 if(!read(p).raw.equals(raw))throw Error('Publication evidence not retained.');
}
const json=r=>Buffer.from(JSON.stringify(r)+'\n');
// Verify the transition using the exact evidence retained by prepare().
 // During publication the original incident can coexist with its hold.
 // Once it is absent, the full archive and preparation receipt are mandatory.
export function observeIdlePublicationProtection(root,binding){
 if(!path.isAbsolute(root)||!hex(binding?.incidentDigest)||!hex(binding?.activityDigest)||!hex(binding?.handoffDigest)||typeof binding.handoffName!=='string'||!new RegExp('^continuity-handoff-'+binding.incidentDigest+'-[a-f0-9-]{36}\\.json$').test(binding.handoffName))throw Error('Bound publication evidence required.');
 plain(root,true);
 if(other.some(n=>exists(path.join(root,n))))throw Error('Other recovery evidence requires review.');
 const marker=path.join(root,names.marker),hold=path.join(root,names.hold);
 const activity=read(path.join(root,'writer-loss-observation-'+binding.incidentDigest+'.json'));
 const handoff=read(path.join(root,binding.handoffName));
 if(activity.digest!==binding.activityDigest||handoff.digest!==binding.handoffDigest)throw Error('Publication activity or handoff changed.');
 const holdRaw=json({schema:1,kind:'live-idle-operational-publication-pending',incidentDigest:binding.incidentDigest,activityDigest:binding.activityDigest,handoffDigest:binding.handoffDigest,...flags});
 const held=exists(hold);
 if(held&&!read(hold).raw.equals(holdRaw))throw Error('Publication hold changed.');
 if(exists(marker)){
  if(read(marker,8192).digest!==binding.incidentDigest)throw Error('Original publication incident changed.');
  return Object.freeze({state:held?'incident-and-hold':'incident-retained',incidentDigest:binding.incidentDigest,...flags});
 }
 if(!held)throw Error('No durable publication protection.');
 const archive=path.join(root,'idle-publication-'+binding.incidentDigest);
 plain(archive,true);
 const archived={marker:read(path.join(archive,'incident.json'),8192),activity:read(path.join(archive,'activity.json')),handoff:read(path.join(archive,'handoff.json'))};
 if(archived.marker.digest!==binding.incidentDigest||!archived.activity.raw.equals(activity.raw)||!archived.handoff.raw.equals(handoff.raw))throw Error('Publication archive changed.');
 const receiptRaw=json({schema:1,kind:'idle-operational-publication-prepared',incidentDigest:binding.incidentDigest,holdDigest:hash(holdRaw),files:{marker:binding.incidentDigest,activity:binding.activityDigest,handoff:binding.handoffDigest},...flags});
 if(!read(path.join(archive,'publication-prepared.json')).raw.equals(receiptRaw))throw Error('Publication preparation receipt changed.');
 return Object.freeze({state:'publication-hold-retained',incidentDigest:binding.incidentDigest,holdDigest:hash(holdRaw),receiptDigest:hash(receiptRaw),...flags});
}
// Full-outage evidence is a different kind of receipt. It cannot be
// accepted by the production continuity publication entry or its finalizer.
function validFullOutagePreparation(r,binding){
 return r?.schema===1&&r.kind==='full-outage-writer-handoff-observation'&&r.incidentDigest===binding.incidentDigest&&
 r.continuousWitnessVerified===false&&r.newGuardianEstablished===true&&r.writerRetained===true&&r.transactionFenceReleased===true&&
 r.accountingVerified===false&&r.databaseIdentityMatched===true&&r.exclusiveReviewCompleted===true&&r.reconstructionMatched===true&&
 r.preOutageProjectionMatched===true&&r.publicTableBaselineStatus==='matched'&&r.catalogBaselineStatus==='matched'&&
 hex(r.observationDigest)&&hex(r.projectionBaselineDigest)&&hex(r.publicTableBaselineDigest)&&r.publicTableBaselineDigest===r.returnedTableDigest&&
 hex(r.preOutageCatalog?.catalogDigest)&&hex(r.preOutageCatalog?.sequenceDigest)&&
 r.preOutageCatalog.catalogDigest===r.returnedCatalog?.catalogDigest&&r.preOutageCatalog.sequenceDigest===r.returnedCatalog?.sequenceDigest&&
 r.structuralReview?.state==='structural-checks-matched'&&Object.keys(flags).every(k=>r[k]===false);
}
async function prepare(root,binding,scope,fullOutage=false){
 if(!path.isAbsolute(root)||!hex(binding?.incidentDigest)||!hex(binding?.activityDigest)||!hex(binding?.handoffDigest)||typeof scope?.assertProtected!=='function'||!scope.signal)throw Error('Protected idle publication required.');
 plain(root,true);
 const marker=path.join(root,names.marker),hold=path.join(root,names.hold);
 const activity=path.join(root,'writer-loss-observation-'+binding.incidentDigest+'.json');
 // The caller supplies the exact receipt filename, not an arbitrary path.
 const prefix=fullOutage?'full-outage-handoff-':'continuity-handoff-';
 if(typeof binding.handoffName!=='string'||!new RegExp('^'+prefix+binding.incidentDigest+'-[a-f0-9-]{36}\\.json
 const handoff=path.join(root,binding.handoffName);
 const original={marker:read(marker,8192),activity:read(activity),handoff:read(handoff)};
 if(original.marker.digest!==binding.incidentDigest||original.activity.digest!==binding.activityDigest||original.handoff.digest!==binding.handoffDigest||original.marker.record.reason!=='writer-lease-lost'||original.marker.record.reconciliationRequired!==true||original.activity.record.activity!=='idle-observed'||original.activity.record.incidentDigest!==binding.incidentDigest||(fullOutage?!validFullOutagePreparation(original.handoff.record,binding):(original.handoff.record.kind!=='continuity-writer-handoff-observation'||original.handoff.record.incidentDigest!==binding.incidentDigest||original.handoff.record.writerRetained!==true||original.handoff.record.transactionFenceReleased!==true||Object.keys(flags).some(k=>original.handoff.record[k]!==false))))throw Error('Idle publication evidence mismatch.');
 if(exists(hold)||other.some(n=>exists(path.join(root,n))))throw Error('Other recovery evidence requires review.');
 const check=async stage=>{scope.signal.throwIfAborted();if(await scope.assertProtected(stage)!==true)throw Error('Idle publication protection unavailable.');scope.signal.throwIfAborted();};
 const verifyOriginal=()=>{for(const [key,file] of Object.entries({marker,activity,handoff}))if(!read(file).raw.equals(original[key].raw))throw Error('Original publication evidence changed.');};
 await check('before-hold');verifyOriginal();
 // The original incident is never removed before this independent hold has
 // been flushed and read back. Every later failure retains the hold.
 const holdRaw=json({schema:1,kind:fullOutage?'full-outage-publication-rehearsal-pending':'live-idle-operational-publication-pending',incidentDigest:binding.incidentDigest,activityDigest:binding.activityDigest,handoffDigest:binding.handoffDigest,...flags});
 retain(hold,holdRaw);
 const verifyHold=()=>{if(!read(hold).raw.equals(holdRaw))throw Error('Publication hold changed.');};
 const archive=path.join(root,'idle-publication-'+binding.incidentDigest);
 fs.mkdirSync(archive,{mode:0o700});syncDir(root);plain(archive,true);
 const archived={marker:path.join(archive,'incident.json'),activity:path.join(archive,'activity.json'),handoff:path.join(archive,'handoff.json')};
 for(const [key,file] of Object.entries(archived)){await check('archive-'+key);verifyHold();verifyOriginal();retain(file,original[key].raw);}
 const verifyArchive=()=>{for(const [key,file] of Object.entries(archived))if(!read(file).raw.equals(original[key].raw))throw Error('Publication archive changed.');};
 const receipt=path.join(archive,'publication-prepared.json');
 const receiptRaw=json({schema:1,kind:'idle-operational-publication-prepared',incidentDigest:binding.incidentDigest,holdDigest:hash(holdRaw),files:Object.fromEntries(Object.entries(original).map(([k,v])=>[k,v.digest])),...flags});
 retain(receipt,receiptRaw);
 await check('before-marker-removal');verifyHold();verifyOriginal();verifyArchive();
 if(!read(receipt).raw.equals(receiptRaw)||other.some(n=>exists(path.join(root,n))))throw Error('Publication context changed.');
 fs.unlinkSync(marker);syncDir(root);
 // No completion/activation here: the independent hold must remain until
 // native application ownership, checkpoint rearming and release are proven.
 await check('after-marker-removal');verifyHold();verifyArchive();
 if(exists(marker)||!read(receipt).raw.equals(receiptRaw))throw Error('Publication evidence changed.');
 return Object.freeze({schema:1,state:'idle-publication-prepared',incidentDigest:binding.incidentDigest,receiptDigest:hash(receiptRaw),startupHoldRetained:true,...flags});
}
// Last synchronous filesystem boundary. It does not set server readiness or
// authorize replay. Caller must still own both database sessions, keep all
// admissions paused, and have flushed the exact rearmed busy checkpoint.
function finalizePrepared(root,binding,rearmed,scope){
 if(typeof scope?.assertProtected!=='function'||typeof scope?.assertRearmedCheckpoint!=='function'||!scope.signal||rearmed?.state!=='idle-checkpoint-rearmed-busy'||rearmed.incidentDigest!==binding?.incidentDigest||!hex(rearmed.checkpointDigest)||!hex(rearmed.publicationReceiptDigest)||!Number.isSafeInteger(rearmed.sequence)||rearmed.sequence<4||rearmed.businessTrafficAllowed!==false||rearmed.operationalReady!==false||rearmed.startupAllowed!==false||rearmed.recoveryAllowed!==false)throw Error('Bound rearmed checkpoint required.');
 const check=()=>{scope.signal.throwIfAborted();if(scope.assertProtected()!==true||scope.assertRearmedCheckpoint(rearmed)!==true)throw Error('Final publication protection unavailable.');scope.signal.throwIfAborted();};
 check();
 const proof=observeIdlePublicationProtection(root,binding);
 if(proof.state!=='publication-hold-retained'||proof.receiptDigest!==rearmed.publicationReceiptDigest)throw Error('Prepared publication differs.');
 const hold=path.join(root,names.hold),holdRaw=read(hold).raw;
 const archive=path.join(root,'idle-publication-'+binding.incidentDigest);
 const completed=path.join(archive,'publication-completed.json');
 const raw=json({schema:1,kind:'idle-publication-completion',incidentDigest:binding.incidentDigest,receiptDigest:proof.receiptDigest,holdDigest:proof.holdDigest,checkpointDigest:rearmed.checkpointDigest,checkpointSequence:rearmed.sequence,...flags});
 retain(completed,raw);
 check();
 const current=observeIdlePublicationProtection(root,binding);
 if(current.state!==proof.state||current.holdDigest!==proof.holdDigest||current.receiptDigest!==proof.receiptDigest||!read(completed).raw.equals(raw))throw Error('Final publication evidence changed.');
 // No asynchronous boundary between removing the hold and returning to the
 // caller. A process crash still leaves the checkpoint busy and the full
 // archive retained. Native crash/restart acceptance is required before use.
 try{
  fs.unlinkSync(hold);syncDir(root);
  if(exists(hold)||exists(path.join(root,names.marker))||other.some(n=>exists(path.join(root,n)))||!read(completed).raw.equals(raw))throw Error('Final publication context changed.');
  return Object.freeze({schema:1,state:'idle-publication-finalized',incidentDigest:binding.incidentDigest,completionDigest:hash(raw),checkpointDigest:rearmed.checkpointDigest,...flags});
 }catch(error){
  // An uncertain removal is not permission to operate. Re-establish the
  // identical hold when possible; never overwrite other recovery evidence.
  if(!exists(hold))retain(hold,holdRaw);
  throw error;
 }
}
// A completion receipt precedes hold removal. It is NOT proof that the
// replacement writer was installed and its checkpoint settled. On a later
// ordinary start, require the separate durable settlement receipt as well.
function publicationCompletion(root,incidentDigest){
 if(!hex(incidentDigest))throw Error('Invalid publication identity.');
 const archive=path.join(root,'idle-publication-'+incidentDigest);
 plain(archive,true);
 const completed=read(path.join(archive,'publication-completed.json'));
 const c=completed.record;
 if(c?.schema!==1||c.kind!=='idle-publication-completion'||c.incidentDigest!==incidentDigest||!hex(c.receiptDigest)||!hex(c.holdDigest)||!hex(c.checkpointDigest)||!Number.isSafeInteger(c.checkpointSequence)||c.checkpointSequence<4||Object.keys(flags).some(k=>c[k]!==false))throw Error('Invalid publication completion.');
 return {archive,completed,c};
}
export function assertNoUnsettledIdlePublication(root){
 let entries;
 try{entries=fs.readdirSync(root);}catch(error){if(error.code==='ENOENT')return true;throw error;}
 for(const name of entries){
  if(!/^idle-publication-/i.test(name))continue;
  if(!/^idle-publication-[a-f0-9]{64}$/.test(name))throw Error('Unresolved idle publication evidence. Startup blocked.');
  try{
   const incidentDigest=name.slice('idle-publication-'.length);
   const {archive,completed,c}=publicationCompletion(root,incidentDigest);
   const settled=read(path.join(archive,'publication-settled.json')).record;
   if(settled?.schema!==1||settled.kind!=='idle-publication-settled'||settled.incidentDigest!==incidentDigest||settled.completionDigest!==completed.digest||settled.rearmedCheckpointDigest!==c.checkpointDigest||settled.sequence!==c.checkpointSequence+1||!hex(settled.checkpointDigest)||settled.phase!=='idle'||Object.keys(flags).some(k=>settled[k]!==false))throw Error('Publication not settled.');
  }catch{throw Error('Unresolved idle publication evidence. Startup blocked.');}
 }
 return true;
}
function retainSettlement(root,finalized,rearmed,settled,assertSettled){
 if(finalized?.state!=='idle-publication-finalized'||rearmed?.state!=='idle-checkpoint-rearmed-busy'||finalized.incidentDigest!==rearmed.incidentDigest||typeof assertSettled!=='function'||assertSettled()!==true||settled?.phase!=='idle'||settled.sequence!==rearmed.sequence+1||!hex(settled.checkpointDigest)||settled.checkpointDigest===rearmed.checkpointDigest||Object.keys(flags).some(k=>finalized[k]!==false))throw Error('Verified idle settlement required.');
 const {archive,completed,c}=publicationCompletion(root,finalized.incidentDigest);
 if(completed.digest!==finalized.completionDigest||c.checkpointDigest!==rearmed.checkpointDigest||c.checkpointSequence!==rearmed.sequence||c.receiptDigest!==rearmed.publicationReceiptDigest||exists(path.join(root,names.marker))||exists(path.join(root,names.hold))||other.some(n=>exists(path.join(root,n))))throw Error('Finalized publication context changed.');
 const raw=json({schema:1,kind:'idle-publication-settled',incidentDigest:c.incidentDigest,completionDigest:completed.digest,rearmedCheckpointDigest:c.checkpointDigest,checkpointDigest:settled.checkpointDigest,sequence:settled.sequence,phase:'idle',...flags});
 retain(path.join(archive,'publication-settled.json'),raw);
 if(assertSettled()!==true)throw Error('Idle settlement protection lost.');
 return true;
}
export function retainLiveIdlePublicationSettlement(root,finalized,rearmed,settled,assertSettled){
 if(!allowLiveIdleOperationalPublication(root))throw Error('Live idle settlement is not authorized for this runtime.');
 return retainSettlement(root,finalized,rearmed,settled,assertSettled);
}
export function rehearseIdlePublicationSettlement(root,finalized,rearmed,settled,assertSettled){
 const real=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(real,root)||!same(path.dirname(real),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(real)))throw Error('Disposable idle publication fixture required.');
 return retainSettlement(real,finalized,rearmed,settled,assertSettled);
}
export function finalizeLiveIdleOperationalPublication(root,binding,rearmed,scope){
 if(!allowLiveIdleOperationalPublication(root))throw Error('Live idle operational finalization is not authorized for this runtime.');
 return finalizePrepared(root,binding,rearmed,scope);
}
export function rehearseIdleOperationalFinalization(root,binding,rearmed,scope){
 const real=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(real,root)||!same(path.dirname(real),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(real)))throw Error('Disposable idle publication fixture required.');
 return finalizePrepared(root,binding,rearmed,scope);
}
export async function prepareLiveIdleOperationalPublication(root,binding,scope){
 if(!allowLiveIdleOperationalPublication(root))throw Error('Live idle operational publication is not authorized for this runtime.');
 return prepare(root,binding,scope);
}
export async function rehearseIdleOperationalPublication(root,binding,scope){
 const real=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(real,root)||!same(path.dirname(real),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(real)))throw Error('Disposable idle publication fixture required.');
 return prepare(real,binding,scope);
}
).test(binding.handoffName))throw Error('Bound handoff receipt required.');
 const handoff=path.join(root,binding.handoffName);
 const original={marker:read(marker,8192),activity:read(activity),handoff:read(handoff)};
 if(original.marker.digest!==binding.incidentDigest||original.activity.digest!==binding.activityDigest||original.handoff.digest!==binding.handoffDigest||original.marker.record.reason!=='writer-lease-lost'||original.marker.record.reconciliationRequired!==true||original.activity.record.activity!=='idle-observed'||original.activity.record.incidentDigest!==binding.incidentDigest||original.handoff.record.kind!=='continuity-writer-handoff-observation'||original.handoff.record.incidentDigest!==binding.incidentDigest||original.handoff.record.writerRetained!==true||original.handoff.record.transactionFenceReleased!==true||Object.keys(flags).some(k=>original.handoff.record[k]!==false))throw Error('Idle publication evidence mismatch.');
 if(exists(hold)||other.some(n=>exists(path.join(root,n))))throw Error('Other recovery evidence requires review.');
 const check=async stage=>{scope.signal.throwIfAborted();if(await scope.assertProtected(stage)!==true)throw Error('Idle publication protection unavailable.');scope.signal.throwIfAborted();};
 const verifyOriginal=()=>{for(const [key,file] of Object.entries({marker,activity,handoff}))if(!read(file).raw.equals(original[key].raw))throw Error('Original publication evidence changed.');};
 await check('before-hold');verifyOriginal();
 // The original incident is never removed before this independent hold has
 // been flushed and read back. Every later failure retains the hold.
 const holdRaw=json({schema:1,kind:'live-idle-operational-publication-pending',incidentDigest:binding.incidentDigest,activityDigest:binding.activityDigest,handoffDigest:binding.handoffDigest,...flags});
 retain(hold,holdRaw);
 const verifyHold=()=>{if(!read(hold).raw.equals(holdRaw))throw Error('Publication hold changed.');};
 const archive=path.join(root,'idle-publication-'+binding.incidentDigest);
 fs.mkdirSync(archive,{mode:0o700});syncDir(root);plain(archive,true);
 const archived={marker:path.join(archive,'incident.json'),activity:path.join(archive,'activity.json'),handoff:path.join(archive,'handoff.json')};
 for(const [key,file] of Object.entries(archived)){await check('archive-'+key);verifyHold();verifyOriginal();retain(file,original[key].raw);}
 const verifyArchive=()=>{for(const [key,file] of Object.entries(archived))if(!read(file).raw.equals(original[key].raw))throw Error('Publication archive changed.');};
 const receipt=path.join(archive,'publication-prepared.json');
 const receiptRaw=json({schema:1,kind:'idle-operational-publication-prepared',incidentDigest:binding.incidentDigest,holdDigest:hash(holdRaw),files:Object.fromEntries(Object.entries(original).map(([k,v])=>[k,v.digest])),...flags});
 retain(receipt,receiptRaw);
 await check('before-marker-removal');verifyHold();verifyOriginal();verifyArchive();
 if(!read(receipt).raw.equals(receiptRaw)||other.some(n=>exists(path.join(root,n))))throw Error('Publication context changed.');
 fs.unlinkSync(marker);syncDir(root);
 // No completion/activation here: the independent hold must remain until
 // native application ownership, checkpoint rearming and release are proven.
 await check('after-marker-removal');verifyHold();verifyArchive();
 if(exists(marker)||!read(receipt).raw.equals(receiptRaw))throw Error('Publication evidence changed.');
 return Object.freeze({schema:1,state:'idle-publication-prepared',incidentDigest:binding.incidentDigest,receiptDigest:hash(receiptRaw),startupHoldRetained:true,...flags});
}
// Last synchronous filesystem boundary. It does not set server readiness or
// authorize replay. Caller must still own both database sessions, keep all
// admissions paused, and have flushed the exact rearmed busy checkpoint.
function finalizePrepared(root,binding,rearmed,scope){
 if(typeof scope?.assertProtected!=='function'||typeof scope?.assertRearmedCheckpoint!=='function'||!scope.signal||rearmed?.state!=='idle-checkpoint-rearmed-busy'||rearmed.incidentDigest!==binding?.incidentDigest||!hex(rearmed.checkpointDigest)||!hex(rearmed.publicationReceiptDigest)||!Number.isSafeInteger(rearmed.sequence)||rearmed.sequence<4||rearmed.businessTrafficAllowed!==false||rearmed.operationalReady!==false||rearmed.startupAllowed!==false||rearmed.recoveryAllowed!==false)throw Error('Bound rearmed checkpoint required.');
 const check=()=>{scope.signal.throwIfAborted();if(scope.assertProtected()!==true||scope.assertRearmedCheckpoint(rearmed)!==true)throw Error('Final publication protection unavailable.');scope.signal.throwIfAborted();};
 check();
 const proof=observeIdlePublicationProtection(root,binding);
 if(proof.state!=='publication-hold-retained'||proof.receiptDigest!==rearmed.publicationReceiptDigest)throw Error('Prepared publication differs.');
 const hold=path.join(root,names.hold),holdRaw=read(hold).raw;
 const archive=path.join(root,'idle-publication-'+binding.incidentDigest);
 const completed=path.join(archive,'publication-completed.json');
 const raw=json({schema:1,kind:'idle-publication-completion',incidentDigest:binding.incidentDigest,receiptDigest:proof.receiptDigest,holdDigest:proof.holdDigest,checkpointDigest:rearmed.checkpointDigest,checkpointSequence:rearmed.sequence,...flags});
 retain(completed,raw);
 check();
 const current=observeIdlePublicationProtection(root,binding);
 if(current.state!==proof.state||current.holdDigest!==proof.holdDigest||current.receiptDigest!==proof.receiptDigest||!read(completed).raw.equals(raw))throw Error('Final publication evidence changed.');
 // No asynchronous boundary between removing the hold and returning to the
 // caller. A process crash still leaves the checkpoint busy and the full
 // archive retained. Native crash/restart acceptance is required before use.
 try{
  fs.unlinkSync(hold);syncDir(root);
  if(exists(hold)||exists(path.join(root,names.marker))||other.some(n=>exists(path.join(root,n)))||!read(completed).raw.equals(raw))throw Error('Final publication context changed.');
  return Object.freeze({schema:1,state:'idle-publication-finalized',incidentDigest:binding.incidentDigest,completionDigest:hash(raw),checkpointDigest:rearmed.checkpointDigest,...flags});
 }catch(error){
  // An uncertain removal is not permission to operate. Re-establish the
  // identical hold when possible; never overwrite other recovery evidence.
  if(!exists(hold))retain(hold,holdRaw);
  throw error;
 }
}
// A completion receipt precedes hold removal. It is NOT proof that the
// replacement writer was installed and its checkpoint settled. On a later
// ordinary start, require the separate durable settlement receipt as well.
function publicationCompletion(root,incidentDigest){
 if(!hex(incidentDigest))throw Error('Invalid publication identity.');
 const archive=path.join(root,'idle-publication-'+incidentDigest);
 plain(archive,true);
 const completed=read(path.join(archive,'publication-completed.json'));
 const c=completed.record;
 if(c?.schema!==1||c.kind!=='idle-publication-completion'||c.incidentDigest!==incidentDigest||!hex(c.receiptDigest)||!hex(c.holdDigest)||!hex(c.checkpointDigest)||!Number.isSafeInteger(c.checkpointSequence)||c.checkpointSequence<4||Object.keys(flags).some(k=>c[k]!==false))throw Error('Invalid publication completion.');
 return {archive,completed,c};
}
export function assertNoUnsettledIdlePublication(root){
 let entries;
 try{entries=fs.readdirSync(root);}catch(error){if(error.code==='ENOENT')return true;throw error;}
 for(const name of entries){
  if(!/^idle-publication-/i.test(name))continue;
  if(!/^idle-publication-[a-f0-9]{64}$/.test(name))throw Error('Unresolved idle publication evidence. Startup blocked.');
  try{
   const incidentDigest=name.slice('idle-publication-'.length);
   const {archive,completed,c}=publicationCompletion(root,incidentDigest);
   const settled=read(path.join(archive,'publication-settled.json')).record;
   if(settled?.schema!==1||settled.kind!=='idle-publication-settled'||settled.incidentDigest!==incidentDigest||settled.completionDigest!==completed.digest||settled.rearmedCheckpointDigest!==c.checkpointDigest||settled.sequence!==c.checkpointSequence+1||!hex(settled.checkpointDigest)||settled.phase!=='idle'||Object.keys(flags).some(k=>settled[k]!==false))throw Error('Publication not settled.');
  }catch{throw Error('Unresolved idle publication evidence. Startup blocked.');}
 }
 return true;
}
function retainSettlement(root,finalized,rearmed,settled,assertSettled){
 if(finalized?.state!=='idle-publication-finalized'||rearmed?.state!=='idle-checkpoint-rearmed-busy'||finalized.incidentDigest!==rearmed.incidentDigest||typeof assertSettled!=='function'||assertSettled()!==true||settled?.phase!=='idle'||settled.sequence!==rearmed.sequence+1||!hex(settled.checkpointDigest)||settled.checkpointDigest===rearmed.checkpointDigest||Object.keys(flags).some(k=>finalized[k]!==false))throw Error('Verified idle settlement required.');
 const {archive,completed,c}=publicationCompletion(root,finalized.incidentDigest);
 if(completed.digest!==finalized.completionDigest||c.checkpointDigest!==rearmed.checkpointDigest||c.checkpointSequence!==rearmed.sequence||c.receiptDigest!==rearmed.publicationReceiptDigest||exists(path.join(root,names.marker))||exists(path.join(root,names.hold))||other.some(n=>exists(path.join(root,n))))throw Error('Finalized publication context changed.');
 const raw=json({schema:1,kind:'idle-publication-settled',incidentDigest:c.incidentDigest,completionDigest:completed.digest,rearmedCheckpointDigest:c.checkpointDigest,checkpointDigest:settled.checkpointDigest,sequence:settled.sequence,phase:'idle',...flags});
 retain(path.join(archive,'publication-settled.json'),raw);
 if(assertSettled()!==true)throw Error('Idle settlement protection lost.');
 return true;
}
export function retainLiveIdlePublicationSettlement(root,finalized,rearmed,settled,assertSettled){
 if(!allowLiveIdleOperationalPublication(root))throw Error('Live idle settlement is not authorized for this runtime.');
 return retainSettlement(root,finalized,rearmed,settled,assertSettled);
}
export function rehearseIdlePublicationSettlement(root,finalized,rearmed,settled,assertSettled){
 const real=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(real,root)||!same(path.dirname(real),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(real)))throw Error('Disposable idle publication fixture required.');
 return retainSettlement(real,finalized,rearmed,settled,assertSettled);
}
export function finalizeLiveIdleOperationalPublication(root,binding,rearmed,scope){
 if(!allowLiveIdleOperationalPublication(root))throw Error('Live idle operational finalization is not authorized for this runtime.');
 return finalizePrepared(root,binding,rearmed,scope);
}
export function rehearseIdleOperationalFinalization(root,binding,rearmed,scope){
 const real=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(real,root)||!same(path.dirname(real),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(real)))throw Error('Disposable idle publication fixture required.');
 return finalizePrepared(root,binding,rearmed,scope);
}
export async function prepareLiveIdleOperationalPublication(root,binding,scope){
 if(!allowLiveIdleOperationalPublication(root))throw Error('Live idle operational publication is not authorized for this runtime.');
 return prepare(root,binding,scope);
}
export async function rehearseIdleOperationalPublication(root,binding,scope){
 const real=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(real,root)||!same(path.dirname(real),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(real)))throw Error('Disposable idle publication fixture required.');
 return prepare(real,binding,scope);
}

// A disposable-only preparation exercise. It intentionally has no matching
// operational finalization entry. The actual startup hold remains retained.
export async function rehearseFullOutagePublicationPreparation(root,binding,scope){
 const real=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(real,root)||!same(path.dirname(real),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(real)))throw Error('Disposable idle publication fixture required.');
 return prepare(real,binding,scope,true);
}
