// Durable authorization for a cold restart AFTER protected child readiness,
// terminal journal verification and exact child shutdown/reclamation.
// No automatic database restore. Marker removal is performed only while a
// fresh dedicated maintenance session owns gate, writer and fence.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {openInstalledUpdateJournal} from './installed-update-journal.mjs';
import {assertInstalledSelection} from './installed-release-selection.mjs';
import {observeInstalledStartupInventory,installedStartupLocations} from './installed-startup-evidence.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {inspectRepairOperationalAuthorization} from './windows-repair-restart-closure.mjs';
import {windowsRepairExecutionEnabled} from './windows-repair-startup-policy.mjs';
import {inspectRecoveryColdRelease} from './writer-loss-cold-start.mjs';
const hash=raw=>createHash('sha256').update(raw).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const idOk=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const equal=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
const dbKeys=['database','databaseOid','systemIdentifier'],bindingKeys=['id','previous','candidate','backup'];
const terminal=j=>j?.schema===1&&idOk(j.id)&&[j.previous,j.candidate,j.backup,j.revision].every(hex)&&j.previous!==j.candidate&&['completed','rolled-back'].includes(j.phase)&&Number.isSafeInteger(j.sequence)&&j.sequence>1;
const markerNames=loc=>loc.platform==='win32'?['maintenance-shutdown.json','maintenance.json']:['maintenance-hold.json'];
const globalHold='installed-update-pending.json',operational='installed-operational-release.json';
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
function directory(p){if(!path.isAbsolute(p)||!samePath(fs.realpathSync(p),p)||!fs.lstatSync(p).isDirectory())throw Error('Invalid operational evidence directory.');}
function stable(a,b){return ['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);}
function read(p,limit=65536){
 const a=fs.lstatSync(p);if(!a.isFile()||!samePath(fs.realpathSync(p),p)||a.size<1||a.size>limit)throw Error('Invalid operational evidence file.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{const b=fs.fstatSync(fd);if(!stable(a,b))throw Error('Operational evidence replaced.');const raw=fs.readFileSync(fd);if(raw.length!==b.size||!stable(b,fs.fstatSync(fd))||!stable(b,fs.lstatSync(p)))throw Error('Operational evidence changed.');return {raw,digest:hash(raw),record:()=>JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};}finally{fs.closeSync(fd);}
}
function syncDir(p){if(process.platform!=='win32'){const fd=fs.openSync(p,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}
function write(p,raw){const fd=fs.openSync(p,'wx',0o600);try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}syncDir(path.dirname(p));}
function retain(p,raw){if(!exists(p))write(p,raw);if(!read(p).raw.equals(raw))throw Error('Retained operational evidence differs.');}
function archive(loc,id){if(!idOk(id))throw Error('Invalid operational update ID.');const folder=path.join(loc.state,'installed-update-recovery',id);directory(folder);return folder;}
function receiptValid(r,loc){
 if(!terminal(r?.journal)||r.schema!==1||r.kind!=='installed-cold-restart-authorization'||r.id!==r.journal.id||r.activationAllowed!==false||r.protectedChildStopped!==true||r.writerReclaimed!==true||!Number.isSafeInteger(r.protectedPid)||r.protectedPid<1||!r.release||r.release.digest!==(r.journal.phase==='completed'?r.journal.candidate:r.journal.previous)||!hex(r.release.serverDigest)||!path.isAbsolute(r.release.project||'')||typeof r.release.version!=='string'||!samePath(r.runtime,loc.runtime)||r.database?.database!=='hardware_pos_ars'||!/^\d{1,10}$/.test(r.database.databaseOid)||!/^\d{1,20}$/.test(r.database.systemIdentifier)||!hex(r.holdDigest)||!hex(r.databaseBindingDigest)||!hex(r.runtimeConfigDigest)||!r.maintenance||Object.keys(r.maintenance).length!==markerNames(loc).length||markerNames(loc).some(n=>!hex(r.maintenance[n])))throw Error('Invalid cold restart authorization.');
 return r;
}
async function verifyTerminal(loc,r,check){
 const folder=archive(loc,r.id),store=await openInstalledUpdateJournal(path.join(folder,'journal'),check);
 const j=await store.readJournal();
 if(!terminal(j)||!equal(j,r.journal,[...bindingKeys,'phase','revision','sequence','prior']))throw Error('Terminal restart journal mismatch.');
 const binding=read(path.join(folder,'release-binding.json')).record();
 const expected=j.phase==='completed'?binding.candidate:binding.previous;
 if(binding.schema!==1||binding.kind!=='installed-release-binding'||binding.id!==r.id||binding.activationAllowed!==false||binding.previous?.digest!==j.previous||binding.candidate?.digest!==j.candidate||!equal(r.release,expected,['project','version','digest','serverDigest']))throw Error('Terminal release binding mismatch.');
 await assertInstalledSelection(loc,r.release);
 await check();return true;
}
export async function retainColdRestartAuthorization(loc,{journal,proof,scope,release,assertStopped}){
 if(!terminal(journal)||proof?.activationAllowed!==false||proof.id!==journal.id||proof.revision!==journal.revision||proof.status!==journal.phase||proof.digest!==release?.digest||!Number.isSafeInteger(proof.processPid)||proof.processPid<1||typeof assertStopped!=='function'||!scope?.signal)throw Error('Authenticated terminal restart evidence required.');
 const check=async()=>{if(scope.signal.aborted||await scope.assertActive()!==true||scope.signal.aborted)throw Error('Restart protection lost.');return true;};
 await check();
 if(await assertStopped()!==true)throw Error('Protected process shutdown unconfirmed.');
 const observed=observeInstalledStartupInventory(loc);
 if(!equal(observed.hold,journal,['id','previous','candidate'])||scope.owner?.database!==observed.database.database||scope.owner?.databaseOid!==observed.database.databaseOid)throw Error('Restart database or hold binding mismatch.');
 const record={schema:1,kind:'installed-cold-restart-authorization',id:journal.id,journal:{...journal},release:{project:release.project,version:release.version,digest:release.digest,serverDigest:release.serverDigest},runtime:loc.runtime,database:observed.database,holdDigest:observed.holdDigest,databaseBindingDigest:observed.databaseBindingDigest,runtimeConfigDigest:observed.runtimeConfigDigest,maintenance:observed.maintenance,protectedPid:proof.processPid,protectedChildStopped:true,writerReclaimed:true,activationAllowed:false};
 receiptValid(record,loc);await verifyTerminal(loc,record,check);
 const folder=archive(loc,journal.id),raw=Buffer.from(JSON.stringify(record)+'\n');
 if(await assertStopped()!==true)throw Error('Protected process restarted.');
 await check();retain(path.join(folder,'cold-restart.json'),raw);await check();return Object.freeze(record);
}
function hasConflictingControl(loc){
 const blocked=/^(?:activation\.json|handoff-pending\.json|cloud-recovery-pending\.json|runtime-switch-intent\.json|runtime-switch-journal\.json|runtime-active\.json|release-selection\.json|repair-interrupted\.json|runtime-activation-interrupted\.json|runtime-previous\.json|runtime-failed-candidate\.json|switch-journal\.json|runtime-migration-interrupted\.json|runtime-switch-pending-.*|journal-history-.*|handoff-stage-.*|handoff-closure.*)$/i;
 return fs.readdirSync(loc.control).some(n=>blocked.test(n));
}

// Inspect only the completed release chain while an incident is still held.
// No restart receipt or permission is issued. Ordinary startup continues to
// reject both incident files unconditionally in unrelated().
export async function compareHeldRelease(loc,binding,check){
 const verify=async()=>{
  if(loc.platform!=='win32'||await check()!==true||hasConflictingControl(loc)||
     [...markerNames(loc),globalHold,'cloud-operational-restart.json'].some(n=>exists(path.join(loc.control,n)))||
     ['.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json',
      '.ars-writer-cold-start.json','.ars-writer-drain-request.json'].some(n=>exists(path.join(loc.runtime,n)))||
     !['.ars-writer-loss.json','.ars-writer-drain.json'].every(n=>exists(path.join(loc.runtime,n))))
   throw Error('Separate maintenance or missing incident evidence.');
  return true;
 };
 await verify();
 const current=read(path.join(loc.control,operational)),r=receiptValid(current.record(),loc);
 if(current.digest!==binding.operationalReceiptDigest||r.journal.phase!=='completed'||
    !samePath(r.release.project,binding.project)||!equal(r.release,binding,['version','serverDigest'])||
    r.release.digest!==binding.releaseDigest||r.journal.revision!==binding.terminalRevision||
    r.databaseBindingDigest!==binding.databaseBindingDigest||r.runtimeConfigDigest!==binding.configurationDigest||
    !equal(r.database,binding.database,dbKeys)||
    !read(path.join(archive(loc,r.id),'cold-restart.json')).raw.equals(current.raw))
  throw Error('Held release differs from its checkpoint.');
 await verifyTerminal(loc,r,verify);
 await verify();
 if(read(path.join(loc.control,operational)).digest!==current.digest)throw Error('Held release changed.');
 return true;
}
function unrelated(loc,coldAuthorizationDigest){
 assertColdMarker(loc,coldAuthorizationDigest);
 if(hasConflictingControl(loc)||['.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json', '.ars-writer-restart-pending.json','.ars-support-review.json'].some(n=>exists(path.join(loc.runtime,n))))throw Error('Unrelated recovery incident blocks restart.');
}
function assertColdMarker(loc,digest){
 const present=exists(path.join(loc.runtime,'.ars-writer-cold-start.json'));
 if(!present&&digest===undefined)return null;
 if(!present||digest===undefined)throw Error('Unrelated recovery incident blocks restart.');
 return inspectRecoveryColdRelease(loc,digest);
}
// The next signed update must adopt the recovered database identity, not
// leave a cloud startup grant pinned to the earlier application executable.
// Capture before publishing the update hold, while the old release is
// independently verifiable; retire only under the new terminal hold.
const cloudReceiptName='cloud-operational-restart.json';
const cloudTransferName='cloud-update-continuity.json';
const cloudArchivedName='previous-cloud-operational-restart.json';
export async function retainCloudUpdateContinuity(loc,{id,previous,candidate,expected,assertProtected}={}){
 if(loc?.platform!=='win32')return null;
 if(!idOk(id)||typeof assertProtected!=='function'||!hex(previous?.digest)||!hex(candidate?.digest)||previous.digest===candidate.digest)throw Error('Bound cloud update continuity required.');
 const p=path.join(loc.control,cloudReceiptName);
 if(!exists(p))return null;
 const folder=archive(loc,id),saved=read(p);
 const current=await inspectOperationalRelease(loc,assertProtected);
 if(!current?.cloudRecoveryId||!equal(current.database,expected,dbKeys)||!samePath(current.release.project,previous.project)||!equal(current.release,previous,['version','serverDigest']))throw Error('Cloud recovery identity differs from current update release.');
 if(await assertProtected()!==true||!read(p).raw.equals(saved.raw))throw Error('Cloud update continuity protection lost.');
 const record={schema:1,kind:'cloud-update-continuity',id,previous:previous.digest,candidate:candidate.digest,recoveryId:current.cloudRecoveryId,database:{...expected},receiptDigest:saved.digest,activationAllowed:false};
 retain(path.join(folder,cloudArchivedName),saved.raw);
 retain(path.join(folder,cloudTransferName),Buffer.from(JSON.stringify(record)+'\n'));
 if(await assertProtected()!==true||!read(p).raw.equals(saved.raw))throw Error('Cloud update continuity changed.');
 return Object.freeze(record);
}
function observeCloudUpdateContinuity(loc,folder,r,published){
 if(loc.platform!=='win32')return null;
 const p=path.join(loc.control,cloudReceiptName),a=path.join(folder,cloudTransferName),b=path.join(folder,cloudArchivedName);
 if(!exists(a)&&!exists(b)){
  if(exists(p))throw Error('Cloud update continuity was not retained before update.');
  return null;
 }
 const saved=read(a),transfer=saved.record(),archived=read(b),cloud=archived.record(),binding=read(path.join(folder,'release-binding.json')).record();
 if(transfer?.schema!==1||transfer.kind!=='cloud-update-continuity'||transfer.id!==r.id||transfer.previous!==r.journal.previous||transfer.candidate!==r.journal.candidate||transfer.activationAllowed!==false||!equal(transfer.database,r.database,dbKeys)||transfer.receiptDigest!==archived.digest||cloud?.schema!==1||cloud.kind!=='windows-cloud-operational-restart'||cloud.recoveryId!==transfer.recoveryId||typeof cloud.recoveryId!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(cloud.recoveryId)||!equal(cloud.database,r.database,dbKeys)||!samePath(cloud.runtime,loc.runtime)||!samePath(cloud.project,binding.previous?.project)||!equal(cloud,binding.previous,['version','serverDigest'])||cloud.operationalReady!==false)throw Error('Cloud update continuity differs.');
 const retained=read(path.join(loc.state,'cloud-recovery-rollback',cloud.recoveryId,cloudReceiptName));
 if(!retained.raw.equals(archived.raw))throw Error('Original cloud restart archive differs.');
 const live=exists(p);
 if(live&&!read(p).raw.equals(archived.raw))throw Error('Live cloud restart authorization changed.');
 if(!live&&(!exists(published)||!read(published).raw.equals(read(path.join(folder,'cold-restart.json')).raw)))throw Error('Cloud restart authorization disappeared before replacement.');
 return {path:p,live,raw:archived.raw,digest:saved.digest};
}
// Idempotent closure: a crash after any legacy marker removal can continue
// only from its identical archived bytes. The global blocker is removed LAST.
// Called inside the native desktop mutex, after the protected transaction
// has closed its original session. No unrelated process is terminated.
export async function finalizeInstalledRestart({loc,id,client,expected,assertMutex,assertStopped,verifyRelease,verifyBackup,confirmation}={}){
 if(confirmation!=='RESTART VERIFIED INSTALLED RELEASE'||!idOk(id)||expected?.database!=='hardware_pos_ars'||![assertMutex,assertStopped,verifyRelease,verifyBackup].every(f=>typeof f==='function'))throw Error('Explicit verified restart request required.');
 directory(loc.control);directory(loc.runtime);
 const folder=archive(loc,id),receipt=read(path.join(folder,'cold-restart.json')),r=receiptValid(receipt.record(),loc);
 if(r.id!==id||!equal(r.database,expected,dbKeys))throw Error('Restart database binding mismatch.');
 return withMaintenanceSession(client,expected.database,async session=>{
  const check=async()=>{
   if(await assertMutex()!==true||session.signal.aborted)throw Error('Restart mutex unavailable.');
   await session.assertActive();
   const q=await client.query("SELECT current_database() AS database, system_identifier::text AS \"systemIdentifier\", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
   if(q.rows.length!==1||!equal(q.rows[0],expected,dbKeys)||session.signal.aborted)throw Error('Restart cluster identity mismatch.');
   unrelated(loc);return true;
  };
  const guard=Object.freeze({owner:session.owner,signal:session.signal,assertActive:check});
  const global=path.join(loc.control,globalHold),published=path.join(loc.control,operational);
  const names=[...markerNames(loc),globalHold];
  const wanted=n=>n===globalHold?r.holdDigest:r.maintenance[n];
  const retained=n=>path.join(folder,'closed-'+n);
  const verifyEvidence=async()=>{
   await check();await verifyTerminal(loc,r,check);
   if(!read(path.join(folder,'cold-restart.json')).raw.equals(receipt.raw)||read(path.join(loc.control,'database-binding.json')).digest!==r.databaseBindingDigest||read(path.join(loc.runtime,'.env.local')).digest!==r.runtimeConfigDigest||await assertStopped()!==true)throw Error('Restart evidence changed.');
   for(const n of names){
    const live=path.join(loc.control,n),saved=retained(n);
    if(!exists(live)&&!exists(saved))throw Error('Maintenance evidence missing.');
    if((exists(live)&&read(live).digest!==wanted(n))||(exists(saved)&&read(saved).digest!==wanted(n)))throw Error('Maintenance evidence changed.');
   }
  };
  const continuity=()=>observeCloudUpdateContinuity(loc,folder,r,published);
  const initialCloud=continuity();
  await verifyEvidence();
  // A resumed closure is not exempt from release/backup verification.
  if(await verifyRelease(r.release,guard)!==true||await verifyBackup(r.journal,guard)!==true)throw Error('Verified restart release or backup unavailable.');
  await verifyEvidence();
  if(!exists(global)){
   if(initialCloud?.live||!exists(published)||!read(published).raw.equals(receipt.raw)||names.some(n=>exists(path.join(loc.control,n))))throw Error('Unrecognized interrupted restart closure.');
   return {status:'restart-authorized',digest:r.release.digest,operationalReady:false};
  }
  for(const n of names){const live=path.join(loc.control,n);if(exists(live))retain(retained(n),read(live).raw);else if(read(retained(n)).digest!==wanted(n))throw Error('Retained marker mismatch.');}
  await verifyEvidence();
  // Retain the previous permanent receipt before replacing it. During
  // replacement the global blocker still prohibits all ordinary startup.
  if(exists(published)){
   const old=read(published);if(!old.raw.equals(receipt.raw)){
    receiptValid(old.record(),loc);
    retain(path.join(folder,'previous-operational-release.json'),old.raw);
    const temp=path.join(loc.control,'.operational-'+randomUUID()+'.json');
    write(temp,receipt.raw);await verifyEvidence();
    if(!read(published).raw.equals(old.raw))throw Error('Operational release changed.');
    fs.renameSync(temp,published);syncDir(loc.control);
   }
  }else write(published,receipt.raw);
  if(!read(published).raw.equals(receipt.raw))throw Error('Permanent operational receipt not verified.');
  // Only the replacement receipt, already archived and published with the
  // exact recovered OID, may supersede the old cloud launch grant.
  if(initialCloud){
   await verifyEvidence();
   const current=continuity();
   if(!current||current.digest!==initialCloud.digest||!current.raw.equals(initialCloud.raw)||!read(published).raw.equals(receipt.raw)||!exists(global))throw Error('Cloud update continuity changed.');
   if(current.live){fs.unlinkSync(current.path);syncDir(loc.control);}
   if(continuity()?.live!==false)throw Error('Cloud authorization retirement unconfirmed.');
  }else if(continuity())throw Error('Unexpected cloud update continuity.');
  for(const n of names){
   await verifyEvidence();
   if(!read(published).raw.equals(receipt.raw)||read(retained(n)).digest!==wanted(n))throw Error('Operational closure evidence changed.');
   const live=path.join(loc.control,n);
   if(exists(live)){fs.unlinkSync(live);syncDir(loc.control);}
  }
  await check();
  if(names.some(n=>exists(path.join(loc.control,n)))||!read(published).raw.equals(receipt.raw))throw Error('Restart closure incomplete.');
  return {status:'restart-authorized',digest:r.release.digest,operationalReady:false};
 });
}
// Cloud recovery may change only the registered database OID, never the
// selected application release. Observe the old authorization while the
// independent cloud hold is still active; this is not a startup grant.
export async function observePriorCloudOperationalRelease(loc,{database,project,version,serverDigest,assertProtected}={}){
 if(loc?.platform!=='win32'||typeof assertProtected!=='function'||database?.database!=='hardware_pos_ars'||!path.isAbsolute(project||'')||!hex(serverDigest))throw Error('Bound prior operational release review required.');
 const check=async()=>{if(await assertProtected()!==true)throw Error('Prior operational release protection lost.');return true;};
 await check();
 if(exists(path.join(loc.control,'repair-operational-authorization.json')))throw Error('Existing repair authorization requires a separate compatibility review.');
 const p=path.join(loc.control,operational),pointer=path.join(loc.control,'installed-selected-release.json');
 const hasReceipt=exists(p),hasPointer=exists(pointer);
 if(hasReceipt!==hasPointer)throw Error('Incomplete previous operational release.');
 if(!hasReceipt){await check();if(exists(p)||exists(pointer))throw Error('Prior operational release changed.');return Object.freeze({mode:'initial-installation',receiptDigest:null,pointerDigest:null,activationAllowed:false});}
 const saved=read(p),selected=read(pointer),r=receiptValid(saved.record(),loc);
 if(!equal(r.database,database,dbKeys)||!samePath(r.release.project,project)||r.release.version!==version||r.release.serverDigest!==serverDigest||!read(path.join(archive(loc,r.id),'cold-restart.json')).raw.equals(saved.raw))throw Error('Prior operational release or original database differs.');
 await verifyTerminal(loc,r,check);
 if(!read(p).raw.equals(saved.raw)||!read(pointer).raw.equals(selected.raw))throw Error('Prior operational release changed.');
 await check();
 return Object.freeze({mode:'managed-release',receiptDigest:saved.digest,pointerDigest:selected.digest,activationAllowed:false});
}
// Ordinary startup must use the exact authorized selected release. The old
// installation without a managed pointer/receipt retains its legacy path.
export async function inspectOperationalRelease(loc,assertProtected,coldAuthorizationDigest){
 const cold=assertColdMarker(loc,coldAuthorizationDigest);
 const p=path.join(loc.control,operational);
 const cloud=loc.platform==='win32'&&exists(path.join(loc.control,'cloud-operational-restart.json'));
 const inspectCloud=async priorRelease=>{
  unrelated(loc,coldAuthorizationDigest);
  const {inspectCloudOperationalRestart}=await import('./windows-cloud-operational-closure.mjs');
  const result=await inspectCloudOperationalRestart(loc,{assertProtected,priorRelease});
  if(!result)throw Error('Cloud operational receipt disappeared.');
  if(cold&&(!samePath(cold.project,result.release.project)||!equal(cold,result.release,['version','digest','serverDigest'])||!equal(cold.database,result.database,dbKeys)))throw Error('Cloud cold-start release differs.');
  assertColdMarker(loc,coldAuthorizationDigest);
  return result;
 };
 if(!exists(p)){
  if(loc.platform==='win32'&&exists(path.join(loc.control,'installed-selected-release.json')))throw Error('Selected release has no operational authorization.');
  return cloud?inspectCloud(null):null;
 }
 const raw=read(p),r=receiptValid(raw.record(),loc);
 const folder=archive(loc,r.id);
 if(!read(path.join(folder,'cold-restart.json')).raw.equals(raw.raw))throw Error('Operational restart receipt differs.');
 unrelated(loc,coldAuthorizationDigest);
 if(!cloud&&cold&&(!samePath(cold.project,r.release.project)||!equal(cold,r.release,['version','digest','serverDigest'])||!equal(cold.database,r.database,dbKeys)))throw Error('Cold-start release differs from operational selection.');
 for(const n of [...markerNames(loc),globalHold])if(exists(path.join(loc.control,n)))throw Error('Installed restart closure incomplete.');
 await verifyTerminal(loc,r,assertProtected);
 if(!read(p).raw.equals(raw.raw))throw Error('Operational release changed.');
 assertColdMarker(loc,coldAuthorizationDigest);
 return cloud?inspectCloud(r):r;
}
export async function assertOperationalStartup(client,{project,runtime,version,serverPath,coldAuthorizationDigest}){
 if(!['win32','linux'].includes(process.platform))return;
 const loc=installedStartupLocations(),check=async()=>{
  const locks=await client.query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=1642958133 AND objid=2 AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()) AS owned");
  // The startup gate itself must be held at both checks.
  if(locks.rows.length!==1||locks.rows[0]?.owned!==true)throw Error('Ordinary startup protection unavailable.');
  return true;
 };
 let verifiedRepair=false;
 if(loc.platform==='win32'&&exists(path.join(loc.control,'repair-operational-authorization.json'))){
  if(!windowsRepairExecutionEnabled)throw Error('Repair operational startup is not enabled.');
  const identity=await client.query("SELECT current_database() AS database, system_identifier::text AS \"systemIdentifier\", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
  if(identity.rows.length!==1)throw Error('Repair operational database identity unavailable.');
  await inspectRepairOperationalAuthorization(loc,{project:fs.realpathSync(project),runtime:fs.realpathSync(runtime),version,serverPath,expected:identity.rows[0],assertProtected:check});
  verifiedRepair=true;
 }
 const r=await inspectOperationalRelease(loc,check,coldAuthorizationDigest);
 if(!r){if(verifiedRepair)await check();return verifiedRepair;}
 const actualProject=fs.realpathSync(project),actualRuntime=fs.realpathSync(runtime);
 if(!samePath(actualProject,r.release.project)||version!==r.release.version||!samePath(serverPath,path.join(actualProject,'dist','server.cjs')))throw Error('Unauthorized installed release startup.');
 if(!samePath(actualRuntime,r.runtime)){
  // Mint's registered project may still use symlinks to permanent storage.
  if(loc.platform!=='linux'||['.env.local','uploads','backups'].some(n=>!samePath(fs.realpathSync(path.join(actualProject,n)),path.join(r.runtime,n))))throw Error('Unauthorized installed runtime.');
 }
 const entry=read(serverPath,256*1024*1024);
 if(entry.digest!==r.release.serverDigest)throw Error('Operational executable digest mismatch.');
 const identity=await client.query("SELECT current_database() AS database, system_identifier::text AS \"systemIdentifier\", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
 if(identity.rows.length!==1||!equal(identity.rows[0],r.database,dbKeys))throw Error('Operational database identity mismatch.');
 await check();
 return true;
}
