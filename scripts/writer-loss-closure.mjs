// Internal durable filesystem closure. Native caller must own the desktop mutex
// and a dedicated maintenance session. Never restores or starts the application.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {writerLossClosureEnabled,writerLossClosureBlocker} from './writer-loss-closure-policy.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const required=['.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-loss-review.json','.ars-recovery-request.json','.ars-reconciliation-evidence.json','.ars-recovery-review-decision.json','.ars-authenticated-review.json'];
const optional=['.ars-writer-drain-request.json'];
const holdName='.ars-writer-recovery-pending.json';
const restartRecordName='restart-authorization.json';
const nativeInstanceName='previous-instance.json';
const restartResultName='restart-result.json';
const unchanged=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
function plain(p,dir){
 const s=fs.lstatSync(p);
 if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p)||(dir?!s.isDirectory():!s.isFile()))throw Error('Invalid closure evidence path.');
 return s;
}
function read(p){
 const a=plain(p,false);
 if(a.size<1||a.size>65536)throw Error('Invalid closure evidence size.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{const b=fs.fstatSync(fd);if(!unchanged(a,b))throw Error('Evidence replaced.');
  const raw=fs.readFileSync(fd);if(raw.length!==a.size||!unchanged(a,fs.fstatSync(fd))||!unchanged(a,plain(p,false)))throw Error('Evidence changed.');
  return {raw,digest:hash(raw),record:JSON.parse(raw.toString('utf8'))};
 }finally{fs.closeSync(fd);}
}
function syncDir(p){if(process.platform!=='win32'){const fd=fs.openSync(p,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}
function retain(p,raw){
 const fd=fs.openSync(p,'wx',0o600);
 try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 syncDir(path.dirname(p));
 if(!read(p).raw.equals(raw))throw Error('Evidence copy mismatch.');
}
export function closureBindingValid(b){
 return b?.schema===1&&hex(b.incidentDigest)&&hex(b.reviewDigest)&&hex(b.reconciliationDigest)&&hex(b.finalBackupDigest)&&hex(b.releaseDigest)&&b.database?.database==='hardware_pos_ars'&&typeof b.database.systemIdentifier==='string'&&/^\d{1,20}$/.test(b.database.systemIdentifier)&&typeof b.database.databaseOid==='string'&&/^\d{1,10}$/.test(b.database.databaseOid);
}
function drainMatches(r,incident,sha){
 return r?.schema===1&&r.kind==='incident-session-drained'&&r.pid===incident.pid&&r.incidentDigest===sha&&r.poolDrained===true&&r.writerSessionClosed===true&&r.ordinaryShutdownVerified===false&&r.startupAllowed===false&&r.recoveryAllowed===false;
}
// Internal engine is only reachable via the locked live wrapper or an isolated
// test fixture. The native adapter must independently validate the complete
// authorization chain, not merely the JSON shapes checked here.
async function closeEvidence(root,binding,scope,checks,{retainStartupHold=true}={}){
 if(!closureBindingValid(binding)||!path.isAbsolute(root)||!scope?.signal||typeof scope.assertActive!=='function'||typeof checks!=='function')throw Error('Bound protected closure required.');
 root=path.resolve(root);plain(root,true);
 const check=async(phase)=>{scope.signal.throwIfAborted();if(await scope.assertActive()!==true||await checks(binding,scope,phase)!==true)throw Error('Recovery protection unavailable.');scope.signal.throwIfAborted();};
 await check('before-archive');
 const hold=path.join(root,holdName);
 if(exists(hold))throw Error('Interrupted closure requires independent review.');
 const inventory=Object.fromEntries([...required,...optional.filter(n=>exists(path.join(root,n)))].map(n=>[n,read(path.join(root,n))]));
 const incident=inventory[required[0]];
 if(incident.digest!==binding.incidentDigest||incident.record?.schema!==1||incident.record.reconciliationRequired!==true||!drainMatches(inventory[required[1]].record,incident.record,incident.digest)||inventory['.ars-authenticated-review.json'].digest!==binding.reviewDigest||inventory['.ars-reconciliation-evidence.json'].digest!==binding.reconciliationDigest)throw Error('Incident closure binding mismatch.');
 const names=Object.keys(inventory);
 // Keep the original incident marker until last; the durable hold is retained throughout.
 const removalOrder=names.filter(n=>n!==required[0]).concat(required[0]);
 const original=()=>{for(const n of names)if(!read(path.join(root,n)).raw.equals(inventory[n].raw))throw Error('Incident evidence changed.');};
 original();
 const base=path.join(root,'writer-loss-closed');
 if(!exists(base)){fs.mkdirSync(base,{mode:0o700});syncDir(root);}plain(base,true);
 const folder=path.join(base,binding.incidentDigest);
 if(exists(folder))throw Error('Existing closure archive must be retained.');
 // Write the global blocker BEFORE creating archival state or moving markers.
 const holdRaw=Buffer.from(JSON.stringify({schema:1,kind:'writer-loss-closure-pending',...binding,createdAt:new Date().toISOString(),startupAllowed:false,recoveryAllowed:false})+'\n');
 retain(hold,holdRaw);
 fs.mkdirSync(folder,{mode:0o700});syncDir(base);plain(folder,true);
 const verifyHold=()=>{if(!read(hold).raw.equals(holdRaw))throw Error('Closure hold changed.');};
 for(const n of names){await check('copying');verifyHold();original();retain(path.join(folder,n),inventory[n].raw);}
 const archived=()=>{for(const n of names)if(!read(path.join(folder,n)).raw.equals(inventory[n].raw))throw Error('Archived incident evidence changed.');};
 archived();original();await check('before-removal');verifyHold();
 const record={schema:1,kind:'writer-loss-closure-decision',binding:{...binding},files:Object.fromEntries(names.map(n=>[n,inventory[n].digest])),retainedAt:new Date().toISOString(),liveRestorePerformed:false,operationalReady:false};
 const decision=path.join(folder,'closure-decision.json');
 const decisionRaw=Buffer.from(JSON.stringify(record)+'\n');
 retain(decision,decisionRaw);
 // Before this point no live marker has been removed. After this point the
 // independent hold blocks startup even if the original incident is absent.
 // The adapter's post-archive checks must use the retained originals rather
 // than require the live files after they are moved.
 for(const n of removalOrder){
  await check('removing');verifyHold();archived();
  if(!read(decision).raw.equals(decisionRaw)||!read(path.join(root,n)).raw.equals(inventory[n].raw))throw Error('Closure evidence changed.');
  fs.unlinkSync(path.join(root,n));syncDir(root);
 }
 await check('after-removal');verifyHold();archived();
 if(names.some(n=>exists(path.join(root,n)))||!read(decision).raw.equals(decisionRaw))throw Error('Closure incomplete.');
 // No async gap between final hold comparison and removal. Ordinary startup
 // must still acquire the database handoff gate held by the native caller.
 scope.signal.throwIfAborted();verifyHold();
 // Production closure is only the first half of recovery. Retain the hold
 // until an independently verified native restart handoff is implemented.
 if(!retainStartupHold){fs.unlinkSync(hold);syncDir(root);}
 return {state:'incident-closed-restart-pending',incidentDigest:binding.incidentDigest,startupHoldRetained:retainStartupHold,operationalReady:false,liveRestorePerformed:false};
}
export async function closeWriterLossIncident(root,binding,scope,checks,confirmation){
 if(confirmation!=='CLOSE VERIFIED WRITER INCIDENT')throw Error('Explicit closure approval required.');
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 return closeEvidence(root,binding,scope,checks);
}
// Test harness cannot operate on the production runtime. It accepts only a
// new, explicitly named disposable fixture under the OS temporary directory.
import {tmpdir} from 'node:os';
export async function rehearseWriterLossClosure(root,binding,scope,checks,{retainStartupHold=false}={}){
 const canonical=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(path.dirname(canonical),temp)||!/^ars-writer-closure-test-[A-Za-z0-9]+$/.test(path.basename(canonical)))throw Error('Disposable closure fixture required.');
 return closeEvidence(canonical,binding,scope,checks,{retainStartupHold});
}

// Read-only restart-handoff preflight. No recovery or startup authorization.
// Verify archived root records against the durable hold and closure decision.
// Original artifacts/backup bytes, credentials and installed executable must
// still be independently verified by the eventual native restart coordinator.
const notAuthorized={startupAllowed:false,recoveryAllowed:false,operationalReady:false};
function sameBinding(a,b){
 return closureBindingValid(a)&&closureBindingValid(b)&&['schema','incidentDigest','reviewDigest','reconciliationDigest','finalBackupDigest','releaseDigest'].every(k=>a[k]===b[k])&&['database','systemIdentifier','databaseOid'].every(k=>a.database[k]===b.database[k]);
}
export function inspectWriterLossClosure(root){
 try{
  if(typeof root!=='string'||!path.isAbsolute(root))throw Error('Absolute managed runtime required.');
  root=path.resolve(root);plain(root,true);
  const hold=path.join(root,holdName);
  if(!exists(hold))return {state:'no-closure-hold',...notAuthorized};
  const saved=read(hold),h=saved.record;
  if(h.kind!=='writer-loss-closure-pending'||h.startupAllowed!==false||h.recoveryAllowed!==false||!closureBindingValid(h)||!Number.isFinite(Date.parse(h.createdAt)))throw Error('Invalid closure hold.');
  const base=path.join(root,'writer-loss-closed'),folder=path.join(base,h.incidentDigest);
  if(!exists(base)||!exists(folder))return {state:'closure-interrupted',...notAuthorized};
  plain(base,true);plain(folder,true);
  const decisionPath=path.join(folder,'closure-decision.json');
  if(!exists(decisionPath))return {state:'closure-interrupted',...notAuthorized};
  const decision=read(decisionPath),d=decision.record;
  if(d.schema!==1||d.kind!=='writer-loss-closure-decision'||d.liveRestorePerformed!==false||d.operationalReady!==false||!sameBinding(h,d.binding)||!Number.isFinite(Date.parse(d.retainedAt))||!d.files||typeof d.files!=='object'||Array.isArray(d.files))throw Error('Invalid closure decision.');
  const names=Object.keys(d.files);
  if(!required.every(n=>Object.hasOwn(d.files,n))||names.some(n=>![...required,...optional].includes(n)||!hex(d.files[n])))throw Error('Invalid archive inventory.');
  const additions=[restartRecordName,nativeInstanceName].filter(n=>exists(path.join(folder,n)));
  const actualNames=fs.readdirSync(folder).sort(),expectedNames=[...names,'closure-decision.json',...additions].sort();
  if(JSON.stringify(actualNames)!==JSON.stringify(expectedNames))throw Error('Archive inventory changed.');
  const records={};
  let remaining=0;
  for(const n of names){
   const item=read(path.join(folder,n));
   if(item.digest!==d.files[n])throw Error('Archived evidence changed.');
   records[n]=item.record;
   const live=path.join(root,n);
   if(exists(live)){
    if(read(live).digest!==item.digest)throw Error('Live evidence changed.');
    remaining++;
   }
  }
  if(optional.some(n=>!names.includes(n)&&exists(path.join(root,n))))throw Error('Unarchived live evidence.');
  const incident=records[required[0]];
  if(d.files[required[0]]!==h.incidentDigest||incident.schema!==1||incident.reconciliationRequired!==true||!drainMatches(records[required[1]],incident,h.incidentDigest)||d.files['.ars-authenticated-review.json']!==h.reviewDigest||d.files['.ars-reconciliation-evidence.json']!==h.reconciliationDigest)throw Error('Archived incident binding mismatch.');
  if(additions.includes(restartRecordName)){
   const authorization=read(path.join(folder,restartRecordName)).record;
   if(!restartRecordMatches(authorization,h,decision.digest,saved.digest)||authorization.instanceDigest!==null&&(!additions.includes(nativeInstanceName)||read(path.join(folder,nativeInstanceName)).digest!==authorization.instanceDigest)||authorization.instanceDigest===null&&additions.includes(nativeInstanceName))throw Error('Restart authorization differs.');
  }
  if(!read(hold).raw.equals(saved.raw)||!read(decisionPath).raw.equals(decision.raw))throw Error('Closure changed.');
  return {state:remaining?'closure-interrupted':'closure-archive-matched',incidentDigest:h.incidentDigest,archivedRecords:names.length,remainingLiveRecords:remaining,archiveIntegrityObserved:true,...notAuthorized};
 }catch{return {state:'closure-unavailable-or-invalid',...notAuthorized};}
}

function restartRecordMatches(r,b,decisionDigest,holdDigest){
 return r?.schema===1&&r.kind==='writer-loss-restart-authorization'&&sameBinding(r.binding,b)&&r.decisionDigest===decisionDigest&&r.holdDigest===holdDigest&&hex(r.decisionDigest)&&hex(r.holdDigest)&&hex(r.serverDigest)&&typeof r.project==='string'&&path.isAbsolute(r.project)&&typeof r.version==='string'&&/^\d+\.\d+\.\d+$/.test(r.version)&&Number.isSafeInteger(r.previousPid)&&r.previousPid>0&&(r.instanceDigest===null||hex(r.instanceDigest))&&r.liveRestorePerformed===false&&r.operationalReady===false&&Number.isFinite(Date.parse(r.authorizedAt));
}
// Caller holds native desktop locks AND the same fenced database session
// used for closure. This is a durable authorization, not a readiness claim.
async function prepareRestart(root,binding,release,pid,scope,assertProtected,instancePath){
 root=path.resolve(root);
 const check=async()=>{scope.signal.throwIfAborted();if(await scope.assertActive()!==true||await assertProtected()!==true)throw Error('Restart protection unavailable.');scope.signal.throwIfAborted();};
 await check();
 const hold=path.join(root,holdName),h=read(hold),folder=path.join(root,'writer-loss-closed',binding.incidentDigest),decision=read(path.join(folder,'closure-decision.json'));
 if(!sameBinding(h.record,binding)||inspectWriterLossClosure(root).state!=='closure-archive-matched'||release?.digest!==binding.releaseDigest||!hex(release.serverDigest)||!path.isAbsolute(release.project??'')||! /^\d+\.\d+\.\d+$/.test(release.version??'')||!Number.isSafeInteger(pid)||pid<1||read(path.join(folder,required[0])).record.pid!==pid)throw Error('Bound archived closure and release required.');
 let instance=null;
 if(instancePath!==null){
  if(!path.isAbsolute(instancePath)||path.basename(instancePath)!=='instance.json')throw Error('Managed process record required.');
  instance=read(instancePath);
  if(instance.record.schema!==1||instance.record.pid!==pid||typeof instance.record.project!=='string'||!same(instance.record.project,release.project))throw Error('Previous process record mismatch.');
  retain(path.join(folder,nativeInstanceName),instance.raw);
 }
 const record={schema:1,kind:'writer-loss-restart-authorization',binding,decisionDigest:decision.digest,holdDigest:h.digest,project:release.project,version:release.version,serverDigest:release.serverDigest,previousPid:pid,instanceDigest:instance?.digest??null,authorizedAt:new Date().toISOString(),liveRestorePerformed:false,operationalReady:false};
 if(!restartRecordMatches(record,binding,decision.digest,h.digest))throw Error('Invalid restart authorization.');
 const receipt=path.join(folder,restartRecordName),raw=Buffer.from(JSON.stringify(record)+'\n');
 retain(receipt,raw);
 await check();
 if(inspectWriterLossClosure(root).state!=='closure-archive-matched'||!read(hold).raw.equals(h.raw)||!read(receipt).raw.equals(raw))throw Error('Restart evidence changed.');
 if(instance){
  if(!read(instancePath).raw.equals(instance.raw)||!read(path.join(folder,nativeInstanceName)).raw.equals(instance.raw))throw Error('Previous process record changed.');
  fs.unlinkSync(instancePath);syncDir(path.dirname(instancePath));
 }
 // No native stopped-process check after removing its live record; all
 // checks ran with the record intact, and the mutex and fence still hold.
 scope.signal.throwIfAborted();
 if(await scope.assertActive()!==true)throw Error('Restart protection lost.');
 if(!read(hold).raw.equals(h.raw)||!read(receipt).raw.equals(raw)||inspectWriterLossClosure(root).state!=='closure-archive-matched')throw Error('Restart authorization changed.');
 fs.unlinkSync(hold);syncDir(root);
 return Object.freeze({state:'restart-authorized',incidentDigest:binding.incidentDigest,authorizationDigest:hash(raw),previousPid:pid,release:{project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest},operationalReady:false});
}
export async function authorizeWriterLossRestart(root,binding,release,pid,scope,assertProtected,loc,confirmation){
 if(confirmation!=='AUTHORIZE VERIFIED INCIDENT RESTART')throw Error('Explicit restart approval required.');
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 if(!loc||!['win32','linux'].includes(loc.platform)||loc.platform!==process.platform||!same(root,loc.runtime))throw Error('Registered runtime required.');
 return prepareRestart(root,binding,release,pid,scope,assertProtected,loc.platform==='win32'?path.join(loc.control,'instance.json'):null);
}
export async function rehearseWriterLossRestart(root,binding,release,pid,scope,assertProtected,{instance=false}={}){
 const canonical=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(path.dirname(canonical),temp)||!/^ars-writer-closure-test-[A-Za-z0-9]+$/.test(path.basename(canonical)))throw Error('Disposable closure fixture required.');
 return prepareRestart(canonical,binding,release,pid,scope,assertProtected,instance?path.join(canonical,'instance.json'):null);
}

// Record only an exact native readiness observation. The authorization is
// retained, never replaced by a successful-looking result after a failure.
export async function recordWriterLossRestartResult(root,authorization,ready,assertMutex){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 return retainRestartResult(root,authorization,ready,assertMutex);
}
async function retainRestartResult(root,authorization,ready,assertMutex){
 if(!path.isAbsolute(root)||authorization?.state!=='restart-authorized'||!hex(authorization.incidentDigest)||!hex(authorization.authorizationDigest)||typeof assertMutex!=='function'||await assertMutex()!==true)throw Error('Bound native restart result required.');
 root=path.resolve(root);plain(root,true);
 if(exists(path.join(root,holdName))||[...required,...optional].some(n=>exists(path.join(root,n))))throw Error('Recovery evidence still blocks startup.');
 const folder=path.join(root,'writer-loss-closed',authorization.incidentDigest);
 plain(folder,true);
 const saved=read(path.join(folder,restartRecordName)),r=saved.record;
 if(saved.digest!==authorization.authorizationDigest||r.kind!=='writer-loss-restart-authorization'||r.binding.incidentDigest!==authorization.incidentDigest||r.previousPid!==authorization.previousPid||r.project!==authorization.release?.project||r.version!==authorization.release?.version||r.serverDigest!==authorization.release?.serverDigest||r.binding.releaseDigest!==authorization.release?.digest||ready?.verified!==true||ready.version!==r.version||ready.digest!==r.binding.releaseDigest||!Number.isSafeInteger(ready.pid)||ready.pid<1||ready.pid===r.previousPid)throw Error('Readiness does not match authorization.');
 const result={schema:1,kind:'writer-loss-restart-result',incidentDigest:authorization.incidentDigest,authorizationDigest:saved.digest,releaseDigest:ready.digest,version:ready.version,processId:ready.pid,recordedAt:new Date().toISOString(),readinessObserved:true,liveRestorePerformed:false};
 const raw=Buffer.from(JSON.stringify(result)+'\n');
 if(await assertMutex()!==true||read(path.join(folder,restartRecordName)).digest!==saved.digest)throw Error('Restart evidence changed.');
 retain(path.join(folder,restartResultName),raw);
 if(await assertMutex()!==true||!read(path.join(folder,restartResultName)).raw.equals(raw))throw Error('Restart acknowledgement unavailable.');
 return result;
}
export async function rehearseWriterLossRestartResult(root,authorization,ready,assertMutex){
 const canonical=fs.realpathSync(root),temp=fs.realpathSync(tmpdir());
 if(!same(path.dirname(canonical),temp)||!/^ars-writer-closure-test-[A-Za-z0-9]+$/.test(path.basename(canonical)))throw Error('Disposable closure fixture required.');
 return retainRestartResult(canonical,authorization,ready,assertMutex);
}
