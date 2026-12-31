// Durable, non-authorizing checkpoint for ordinary registered Windows sessions.
// A busy/torn/missing checkpoint is never proof that an interrupted operation settled.
import fs from 'node:fs';
import {assertOperation} from './desktop-transaction-receipt.mjs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {inspectWindowsRepairRuntime} from './windows-repair-runtime-binding.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {createIdleRearmTracker} from './desktop-idle-rearm.mjs';
import {normalizeDesktopRequestFailure} from './mutation-admission-evidence.mjs';
import {allowLiveIdleOperationalPublication} from './writer-loss-closure-policy.mjs';
import {assertNoUnsettledIdlePublication} from './idle-operational-publication.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const pipeOk=x=>typeof x==='string'&&/^ars-pos-[a-f0-9]{32}$/.test(x);
export function checkpointName(pipe){
 if(!pipeOk(pipe))throw Error('Invalid desktop session identity.');
 return 'session-checkpoint-'+pipe.slice(8)+'.json';
}
// Only a missing file permits the second copy. A changed or unreadable
// primary is conflicting evidence and must never be silently replaced.
export function restartCheckpointName(control,pipe){
 const primary=checkpointName(pipe);
 try{fs.lstatSync(path.join(control,primary));return primary;}
 catch(error){if(error.code!=='ENOENT')throw error;}
 const reserve=primary+'.reserve';
 const saved=parseDesktopEvidence(readDesktopEvidence(path.join(control,reserve)));
 if(saved.pipe!==pipe||!['idle','drained'].includes(saved.phase)||Object.hasOwn(saved,'checkout')||Object.hasOwn(saved,'operation'))
  throw Error('No settled desktop checkpoint available.');
 return reserve;
}
export function readDesktopEvidence(p,max=65536){
 const s=fs.lstatSync(p);
 if(!s.isFile()||s.nlink!==1||s.size<1||s.size>max||!same(fs.realpathSync(p),p))throw Error('Invalid desktop restart evidence.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{
  if(!stable(s,fs.fstatSync(fd)))throw Error('Desktop restart evidence replaced.');
  const raw=fs.readFileSync(fd);
  if(raw.length!==s.size||!stable(s,fs.fstatSync(fd))||!stable(s,fs.lstatSync(p)))throw Error('Desktop restart evidence changed.');
  return {raw,digest:digest(raw)};
 }finally{fs.closeSync(fd);}
}
export const parseDesktopEvidence=s=>JSON.parse(s.raw.toString('utf8').replace(/^\uFEFF/,''));
export function assertNoDesktopRestartIncident(loc){
 const controls=['maintenance.json','maintenance-shutdown.json','activation.json','handoff-pending.json','installed-update-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','runtime-previous.json','runtime-failed-candidate.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','runtime-migration-interrupted.json','switch-journal.json','installed-selected-release.json','installed-operational-release.json','repair-operational-authorization.json'];
 const runtime=['.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json'];
 const check=(root,names,prefix)=>{
  const st=fs.lstatSync(root);
  if(!st.isDirectory()||!same(fs.realpathSync(root),root))throw Error('Invalid desktop restart location.');
  if(fs.readdirSync(root).some(n=>names.includes(n.toLowerCase())||(prefix&&prefix.test(n))))throw Error('Existing recovery evidence blocks automatic desktop restart.');
 };
 check(loc.control,controls,/^(runtime-switch-pending-|journal-history-|handoff-stage-|handoff-closure)/i);
 check(loc.runtime,runtime);
 assertNoUnsettledIdlePublication(loc.runtime);
}
function readSessionBinding(loc,project,version,requireOrdinary){
 project=fs.realpathSync(project);
 const registered=inspectWindowsRepairRuntime(loc,project);
 if(registered.mode!=='permanent'||!same(registered.runtime,loc.runtime))throw Error('Registered permanent desktop runtime required.');
 if(requireOrdinary)assertNoDesktopRestartIncident(loc);
 const binding=readDesktopEvidence(path.join(loc.control,'database-binding.json'));
 const db=validateInstalledDatabaseBinding('win32',parseDesktopEvidence(binding));
 const config=readDesktopEvidence(path.join(loc.runtime,'.env.local'));
 const server=readDesktopEvidence(path.join(project,'dist','server.cjs'),256*1024*1024);
 const pkg=parseDesktopEvidence(readDesktopEvidence(path.join(project,'package.json')));
 if(typeof version!=='string'||pkg.version!==version)throw Error('Desktop restart release mismatch.');
 return Object.freeze({project,runtime:loc.runtime,version,serverDigest:server.digest,configurationDigest:config.digest,databaseBindingDigest:binding.digest,registrationDigest:registered.registrationDigest,installationIdentityDigest:registered.installationIdentityDigest,database:{database:db.database,databaseOid:db.databaseOid,systemIdentifier:db.systemIdentifier}});
}
// Retained intents are independent of a checkpoint's phase. Unknown or
// unreadable directory state fails closed, including malformed filenames.
export function hasRetainedDesktopCommitIntent(control){
 return fs.readdirSync(control).some(n=>/^commit-intent-/i.test(n));
}
export function captureDesktopSessionBinding(loc,project,version){
 return readSessionBinding(loc,project,version,true);
}
// Observation only for an already protected incident in the same process.
// Unlike ordinary startup, it can inspect the registration with an incident
// present. It is never used to authorize startup or bypass the marker guard.
export function observeProtectedDesktopSessionBinding(loc,project,version){
 return readSessionBinding(loc,project,version,false);
}
export async function verifyDesktopSessionDatabase(client,identity){
 const q=await client.query("SELECT current_database() AS database, system_identifier::text AS \"systemIdentifier\", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
 if(q.rows?.length!==1||!isDeepStrictEqual(q.rows[0],identity.database))throw Error('Registered desktop database identity differs.');
}
function createCheckpoint({file,identity,mayIdle},fixtureOnly=false){
 if(!identity||!pipeOk(identity.pipe)||!Number.isSafeInteger(identity.pid)||identity.pid<1||path.basename(file)!==checkpointName(identity.pipe)||typeof mayIdle!=='function')throw Error('Invalid desktop checkpoint session.');
 let sequence=0,active=1,fault=false,phase='busy',current;
 let checkout=null,checkoutOwner=null,operation=null,operationOwner=null;
 let readers=0;
 let rearm=createIdleRearmTracker();
 // Diagnostic counters do not participate in authorization or checkpoint schema.
 const categories=['startup','database','request','background','unspecified'];
 const pending=Object.fromEntries(categories.map(k=>[k,k==='startup'?1:0]));
 const reasons=['activity-failed','uncaught-exception','unhandled-rejection','background-stage-failed'];
 const stages=['outstanding-schedules','local-backup','cloud-backup','whatsapp-reminders','owner-digest','system-notifications','invoice-email','customer-email-recovery','customer-consent-revocation','customer-email-planning','customer-email-delivery','owner-proof'];
 let backgroundStage=null;
 const diagnostic=(reason,category,requestFailure=undefined)=>{
  if(!reasons.includes(reason)||!categories.includes(category))return false;
  try{
   const saved=readDesktopEvidence(file);
   if(saved.digest!==current)return false;
   const report=path.join(path.dirname(file),'session-diagnostic-'+identity.pipe.slice(8)+'-'+reason+'.json');
   const request=category==='request'?normalizeDesktopRequestFailure(requestFailure):undefined;
   const raw=Buffer.from(JSON.stringify({schema:1,kind:'windows-desktop-session-diagnostic',pid:identity.pid,pipe:identity.pipe,sequence,checkpointDigest:current,phase,reason,category,backgroundStage,active,activeByCategory:{...pending},fault,...(request?{request}:{}),startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false})+'\n');
   if(!same(fs.realpathSync(path.dirname(file)),path.dirname(file)))return false;
   const fd=fs.openSync(report,'wx',0o600);
   try{if(fs.writeSync(fd,raw,0,raw.length,0)!==raw.length)throw Error('Incomplete session diagnostic.');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
   return true;
  }catch{return false;}
 };
 const reserve=file+'.reserve';
 const persist=(target,raw,initial)=>{
  const fd=fs.openSync(target,initial?'wx':'r+',0o600);
  try{
   const st=fs.fstatSync(fd);
   if(!st.isFile()||st.nlink!==1)throw Error('Invalid desktop checkpoint file.');
   if(!initial)fs.ftruncateSync(fd,0);
   if(fs.writeSync(fd,raw,0,raw.length,0)!==raw.length)throw Error('Incomplete desktop checkpoint write.');
   fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
  const observed=readDesktopEvidence(target);
  if(!observed.raw.equals(raw))throw Error('Desktop checkpoint write not verified.');
  return observed;
 };
 const readCurrent=()=>{
  try{return readDesktopEvidence(file);}
  catch(error){
   if(error.code!=='ENOENT'||active||fault||phase!=='idle'||hasRetainedDesktopCommitIntent(path.dirname(file)))throw error;
   const other=readDesktopEvidence(reserve);
   if(other.digest!==current)throw Error('Desktop checkpoint changed.');
   return persist(file,other.raw,true);
  }
 };
 // Invalidate the settled reserve BEFORE admitting work. Publish it last
 // on a clean settlement. Neither a stale copy nor a busy one can be used
 // to infer the outcome of an interrupted write.
 const publish=(next,initial=false)=>{
  if(!initial&&readCurrent().digest!==current)throw Error('Desktop checkpoint changed.');
  if(next!=='busy'){checkout=null;checkoutOwner=null;operation=null;operationOwner=null;}
  const raw=Buffer.from(JSON.stringify({schema:1,kind:'windows-desktop-session-checkpoint',...identity,...(checkout?{checkout}:{}),...(operation?{operation}:{}),sequence:++sequence,phase:next,activationAllowed:false})+'\n');
  let newReserve=initial;
  if(!initial){
   try{if(readDesktopEvidence(reserve).digest!==current)throw Error('Desktop reserve changed.');}
   catch(error){if(error.code!=='ENOENT')throw error;newReserve=true;}
  }
  if(next==='busy')persist(reserve,raw,newReserve);
  const observed=persist(file,raw,initial);
  if(next!=='busy')persist(reserve,raw,newReserve);
  current=observed.digest;phase=next;
 };
 publish('busy',true);
 const revokeCheckout=()=>{
  if(!checkout&&!operation)return;
  checkout=null;checkoutOwner=null;operation=null;operationOwner=null;publish('busy');
 };
 const fail=()=>{fault=true;revokeCheckout();if(phase!=='busy')publish('busy');};
 const settle=(ok=true,category='unspecified',requestFailure=undefined)=>{
  if(!ok){fault=true;revokeCheckout();}
  if(active<1||pending[category]<1){fail();throw Error('Unbalanced desktop activity.');}
  if(!ok)diagnostic('activity-failed',category,requestFailure);
  pending[category]--;
  active--;
  if(active===0&&!fault&&mayIdle()&&phase!=='idle'&&!hasRetainedDesktopCommitIntent(path.dirname(file)))publish('idle');
 };
 const readExistingIdle=()=>{
  if(active!==0||fault||phase!=='idle')return undefined;
  try{
   if(hasRetainedDesktopCommitIntent(path.dirname(file)))return undefined;
   const saved=readCurrent();
   if(saved.digest!==current)return undefined;
   return Object.freeze({checkpointDigest:current,sequence,pid:identity.pid,pipe:identity.pipe});
  }catch{return undefined;}
 };
 const peekSettledCheckpoint=()=>mayIdle()?readExistingIdle():undefined;
 return Object.freeze({
  peekSettledCheckpoint,
  verifyDatabase:client=>verifyDesktopSessionDatabase(client,identity),
  // An absent commit file alone cannot distinguish finished work from
  // an active transaction, a failed request or a damaged checkpoint.
  wakeEvidence(){
   if(!mayIdle()||fault)return {state:'unverified'};
   if(active>0){
    if(phase!=='busy'||readDesktopEvidence(file).digest!==current)return {state:'unverified'};
    return {state:'active'};
   }
   const idle=peekSettledCheckpoint();
   return idle?{state:'settled',digest:idle.checkpointDigest}:{state:'unverified'};
  },
  // Closing prevents publishing idle. Only compare a previously observed
  // digest for an in-flight read. Never expose a new checkpoint at shutdown.
  matchesClosingIdle(expected){
   return hex(expected)&&readExistingIdle()?.checkpointDigest===expected;
  },
  recordDiagnostic(reason){return diagnostic(reason,'unspecified');},
  setBackgroundStage(stage){
   if(stage!==null&&!stages.includes(stage))throw Error('Invalid background diagnostic stage.');
   backgroundStage=stage;
  },
  // Only an isolated, authenticated business command may leave restart
  // evidence. The binding changes before its transaction can commit.
  markOperation(owner,proof){
   assertOperation(proof);
   if(proof.xid!==null||!owner?.open||active-readers!==1||pending.request!==1||phase!=='busy'||fault||!mayIdle()||
      operation||checkout||hasRetainedDesktopCommitIntent(path.dirname(file)))return false;
   operationOwner=owner;operation={...proof};publish('busy');return true;
  },
  bindOperation(owner,id,xid){
   if(!operation)return;
   if(operationOwner!==owner||!owner?.open||operation.id!==id||operation.xid!==null||!xid||
      pending.request!==1||pending.database-readers!==1||fault||!mayIdle()||hasRetainedDesktopCommitIntent(path.dirname(file))){
    revokeCheckout();return;
   }
   operation={...operation,xid};assertOperation(operation);publish('busy');
   return current;
  },
  operationCurrent(owner,id,expected){
   return !!operation&&operation.id===id&&operationOwner===owner&&owner?.open===true&&
    phase==='busy'&&!fault&&mayIdle()&&pending.request===1&&current===expected&&
    readDesktopEvidence(file).digest===current&&readDesktopEvidence(reserve).digest===current;
  },
  settledCommand(owner){
   return owner?.open===true&&active===1&&pending.request===1&&phase==='busy'&&!fault&&mayIdle()&&
     !hasRetainedDesktopCommitIntent(path.dirname(file))&&readDesktopEvidence(file).digest===current&&
     readDesktopEvidence(reserve).digest===current;
  },
  // A checkout is eligible only as the sole admitted request. Nothing
  // else may inherit its recovery proof, even another database checkout.
  markCheckout(owner,id,fingerprint,shop,actor){
   if(!owner?.open||active!==1||pending.request!==1||phase!=='busy'||fault||!mayIdle()||checkout||operation||hasRetainedDesktopCommitIntent(path.dirname(file)))return false;
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)||!hex(fingerprint)||!shop||!actor)throw Error('Invalid protected request.');
   checkoutOwner=owner;
   checkout={id,fingerprint,scopeDigest:digest(JSON.stringify([shop,actor.toLowerCase()]))};
   publish('busy');return true;
  },
  checkoutProof(owner,expected){
   if(!checkout||owner!==checkoutOwner||!owner?.open||phase!=='busy'||fault||pending.request!==1||
      !mayIdle()||current!==expected||readDesktopEvidence(file).digest!==current||readDesktopEvidence(reserve).digest!==current)return;
   return {...checkout};
  },
  checkoutDigest(owner){
   return checkout&&owner===checkoutOwner&&owner?.open&&phase==='busy'&&!fault&&pending.request===1?current:undefined;
  },
  enter(category='unspecified',owner=undefined,auditedRead=false){
   if(!categories.includes(category)||category==='startup')throw Error('Invalid desktop activity category.');
   // A prior uncertain operation keeps the checkpoint busy; ordinary
   // application safety guards still decide whether further work is allowed.
   // Only a checkout forced into PostgreSQL READ ONLY by the fence
   // can overlap a protected command without changing its identity.
   const reader=category==='database'&&auditedRead===true;
   if(operation&&!reader&&(category!=='database'||owner!==operationOwner||!owner?.open))revokeCheckout();
   if(checkout&&(category!=='database'||owner!==checkoutOwner||!owner?.open))revokeCheckout();
   rearm.activity();
   if(phase!=='busy')publish('busy');
   active++;pending[category]++;if(reader)readers++;
   let done=false;
   return (ok=true,requestFailure=undefined)=>{if(done)return;done=true;if(reader)readers--;settle(ok,category,requestFailure);};
  },
  startupFinished(){settle(true,'startup');},
  // Only this still-running session can settle a transiently unhealthy
  // checkpoint. No fault is reset and no prior process is reinterpreted.
  refreshSettledAfterWriterVerification(){
   if(active!==0||fault||phase!=='busy'||!mayIdle()||hasRetainedDesktopCommitIntent(path.dirname(file)))return false;
   publish('idle');return true;
  },
  // Observation only, not permission to recover. Inspect the exact durable
  // checkpoint before the caller invalidates it on writer loss.
  observeBeforeWriterLoss(){
   if(!peekSettledCheckpoint())return {activity:'unsettled-or-unknown'};
   try{
    const saved=readDesktopEvidence(file);
    if(saved.digest!==current)return {activity:'unsettled-or-unknown'};
    rearm.observe({digest:current,sequence,active,fault,phase});
    return {activity:'idle-observed',checkpointDigest:current,sequence,checkpointSnapshot:saved.raw.toString('base64')};
   }catch{return {activity:'unsettled-or-unknown'};}
  },
  invalidate(){
   rearm.invalidate({digest:current,sequence,active,fault,phase});
   fail();
  },
  // Future same-process publication only. The recovery coordinator must
  // retain its startup hold and own the actual replacement writer throughout.
  // A rearmed checkpoint is not permission to open business traffic.
  rearmAfterProtectedIdlePublication({evidence,publication,assertProtected}){
   if(!fixtureOnly&&!allowLiveIdleOperationalPublication(identity.runtime))throw Error('Live checkpoint rearming is not authorized for this runtime.');
   if(fixtureOnly)assertDisposableCheckpoint(file);
   if(evidence?.state!=='live-idle-evidence-matched'||evidence.pid!==identity.pid||evidence.pipe!==identity.pipe||publication?.state!=='idle-publication-prepared'||publication.incidentDigest!==evidence.incidentDigest||publication.startupHoldRetained!==true||publication.operationalReady!==false||publication.businessTrafficAllowed!==false||!hex(publication.receiptDigest)||typeof assertProtected!=='function'||assertProtected()!==true)throw Error('Protected idle publication required for checkpoint rearming.');
   const saved=readDesktopEvidence(file);
   if(saved.digest!==current)throw Error('Desktop checkpoint changed before rearming.');
   rearm.consume({idleDigest:evidence.idleCheckpointDigest,idleSequence:evidence.sequence,busyDigest:current,expectedBusyDigest:evidence.checkpointDigest,sequence,active,fault,phase});
   // Keep a durable busy checkpoint while the publication hold exists.
   // A subsequent ordinary activity may settle it only after the application
   // has independently been released. No uncertain prior activity is reset.
   publish('busy');
   if(assertProtected()!==true)throw Error('Checkpoint rearm protection lost.');
   fault=false;
   rearm=createIdleRearmTracker();
   return Object.freeze({schema:1,state:'idle-checkpoint-rearmed-busy',checkpointDigest:current,sequence,incidentDigest:evidence.incidentDigest,publicationReceiptDigest:publication.receiptDigest,startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false});
  },
  // Only after final publication, with the replacement writer owned by
  // the server. No request has yet entered, and the original busy checkpoint
  // must be the exact one that was rearmed.
  finishProtectedIdlePublication(rearmed,assertReleased){
   if(!fixtureOnly&&!allowLiveIdleOperationalPublication(identity.runtime))throw Error('Live checkpoint release is not authorized for this runtime.');
   if(fixtureOnly)assertDisposableCheckpoint(file);
   if(rearmed?.state!=='idle-checkpoint-rearmed-busy'||rearmed.checkpointDigest!==current||rearmed.sequence!==sequence||active!==0||fault||phase!=='busy'||typeof assertReleased!=='function'||assertReleased()!==true||!mayIdle()||readDesktopEvidence(file).digest!==current)throw Error('Rearmed checkpoint cannot settle.');
   publish('idle');
   return true;
  },
  finishShutdown(verifiedHealthy){
   // Non-authorizing, bounded diagnostics: one record per failed shutdown.
   // Never change the checkpoint or grant startup because a diagnostic exists.
   const retainedIntent=hasRetainedDesktopCommitIntent(path.dirname(file));
   if(verifiedHealthy!==true||active!==0||fault||retainedIntent){
    try{
     const report=path.join(path.dirname(file),'shutdown-diagnostic-'+identity.pipe.slice(8)+'.json');
     const raw=Buffer.from(JSON.stringify({schema:1,kind:'windows-desktop-shutdown-diagnostic',pid:identity.pid,sequence,phase,active,fault,verifiedHealthy:verifiedHealthy===true,retainedIntent,startupAllowed:false,recoveryAllowed:false})+'\n');
     if(!same(fs.realpathSync(path.dirname(file)),path.dirname(file)))throw Error('Invalid diagnostic directory.');
     const fd=fs.openSync(report,'wx',0o600);
     try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    }catch{/* Diagnostic failure cannot change the failed shutdown decision. */}
    return false;
   }
   publish('drained');return true;
  }
 });
}
// The production constructor never accepts a policy override.
export function createDesktopSessionCheckpoint(options){
 return createCheckpoint(options);
}
function assertDisposableCheckpoint(file){
 const root=path.dirname(file),temp=fs.realpathSync(tmpdir());
 if(!path.isAbsolute(file)||!same(root,fs.realpathSync(root))||!same(path.dirname(root),temp)||!/^ars-idle-publication-test-[A-Za-z0-9]+$/.test(path.basename(root)))throw Error('Disposable checkpoint fixture required.');
}
export function createDisposableIdlePublicationCheckpoint(options){
 assertDisposableCheckpoint(options.file);
 return createCheckpoint(options,true);
}
function readDesktopRestartEvidence(loc,project,version){
 const binding=captureDesktopSessionBinding(loc,project,version);
 const record=readDesktopEvidence(path.join(loc.control,'instance.json'),8192),r=parseDesktopEvidence(record);
 if(r?.schema!==1||!same(r.project,project)||!Number.isSafeInteger(r.pid)||r.pid<1||typeof r.startedUtc!=='string'||!/^[1-9]\d{0,18}$/.test(r.startedUtc)||!pipeOk(r.pipe))throw Error('Invalid previous desktop process identity.');
 const name=restartCheckpointName(loc.control,r.pipe);
 const saved=readDesktopEvidence(path.join(loc.control,name)),p=parseDesktopEvidence(saved);
 const {schema,kind,pid,pipe,sequence,phase,activationAllowed,checkout,operation,...actual}=p;
 if(Object.hasOwn(p,'operation')&&(!operation||phase!=='busy'||Object.hasOwn(p,'checkout')))throw Error('Unexpected operation marker.');
 if(Object.hasOwn(p,'checkout')&&phase!=='busy')throw Error('Unexpected checkout marker.');
 if(schema!==1||kind!=='windows-desktop-session-checkpoint'||pid!==r.pid||pipe!==r.pipe||!Number.isSafeInteger(sequence)||sequence<2||activationAllowed!==false||!isDeepStrictEqual(actual,binding)||!hex(saved.digest))throw Error('Previous desktop operations are not proven settled.');
 return Object.freeze({binding,recordDigest:record.digest,checkpointDigest:saved.digest,checkpointName:name,pid:r.pid,startedUtc:r.startedUtc,phase,pipe:r.pipe,...(operation?{operation}:{}),...(checkout?{checkout}:{})});
}
// Observational entry deliberately does NOT authorize a busy session.
export function observeDesktopRestartEvidence(loc,project,version){
 const evidence=readDesktopRestartEvidence(loc,project,version);
 if(!['idle','drained','busy'].includes(evidence.phase))throw Error('Invalid desktop session phase.');
 return Object.freeze({...evidence,startupAllowed:false,recoveryAllowed:false});
}
export function inspectDesktopRestartCheckpoint(loc,project,version){
 const {pipe,...evidence}=readDesktopRestartEvidence(loc,project,version);
 if(!['idle','drained'].includes(evidence.phase))throw Object.assign(Error('Previous desktop operations are not proven settled.'),{code:evidence.phase==='busy'?'ARS-DESKTOP-CHECKPOINT-BUSY':'ARS-DESKTOP-CHECKPOINT-INVALID'});
 // An unresolved COMMIT intent is independent evidence, even when a
 // checkpoint claims idle. Never remove it or infer a transaction outcome.
 if(hasRetainedDesktopCommitIntent(loc.control))throw Object.assign(Error('Retained database commit intent requires protected review.'),{code:'ARS-DESKTOP-COMMIT-INTENT'});
 return Object.freeze(evidence);
}
