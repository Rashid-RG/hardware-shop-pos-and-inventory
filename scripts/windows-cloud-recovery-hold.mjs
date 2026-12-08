// Durable activation hold preparation only. No database switch or reopening.
// The future native coordinator must retain its mutex and independently
// revalidate the original DB, candidate, and rollback evidence before calling.
import {createHash} from 'node:crypto';
import {join,resolve,isAbsolute} from 'node:path';
import {lstat,realpath,open} from 'node:fs/promises';
import {lstatSync} from 'node:fs';
import {readBoundFile} from './windows-final-backup-binding.mjs';
import {windowsCloudCandidateNames} from './windows-cloud-candidate-stage.mjs';
import {isDeepStrictEqual} from 'node:util';
import {prepareWindowsCloudRegistrationPair,classifyWindowsCloudRegistration} from './windows-cloud-registration-pair.mjs';
import {verifyFinalBackupBinding} from './windows-final-backup-binding.mjs';
const hash=raw=>createHash('sha256').update(raw).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const oid=x=>typeof x==='string'&&/^[1-9][0-9]{0,9}$/.test(x)&&BigInt(x)<=4294967295n;
const members=['cloud-recovery-protected-rollback.json','cloud-recovery-maintenance-binding.json','cloud-recovery-cutover-admission.json','cloud-candidate-intent.json','cloud-candidate-created.json','cloud-candidate-verified.json','cloud-original-database-binding.json','cloud-original-runtime-registration.json','cloud-candidate-database-binding.json','cloud-candidate-runtime-registration.json'];
export function validatePreparedCloudHandoff(record,recoveryId){
 if(record?.schema!==1||record.kind!=='windows-cloud-prepared-candidate'||record.recoveryId!==recoveryId||!isDeepStrictEqual(record.names,windowsCloudCandidateNames(recoveryId))||!oid(record.originalDatabaseOid)||!oid(record.candidateDatabaseOid)||record.originalDatabaseOid===record.candidateDatabaseOid||typeof record.systemIdentifier!=='string'||!/^[1-9][0-9]{0,19}$/.test(record.systemIdentifier)||!hex(record.installationDigest)||! /^[A-F0-9]{64}:[A-F0-9]{64}$/.test(record.maintenanceDigest||'')||! /^[A-F0-9]{64}$/.test(record.configDigest||'')||record.connectionsDisabled!==true||record.originalPreserved!==true||record.operationalRecoveryAuthorized!==false||record.startupAllowed!==false||record.continuousExclusionVerified!==false||Object.keys(record.evidenceDigests||{}).length!==members.length||!members.every(n=>hex(record.evidenceDigests[n])))throw Error('Invalid prepared cloud handoff.');
 if((record.maintenanceRequestId!==undefined||record.maintenanceRequestDigest!==undefined)&&(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(record.maintenanceRequestId||'')||!hex(record.maintenanceRequestDigest)))throw Error('Invalid retained maintenance request.');
 return true;
}
function verifyRetainedMaintenanceRequest(folder,handoff){
 if(handoff.maintenanceRequestId===undefined)return;
 const raw=readBoundFile(join(folder,'cloud-maintenance-request.json'),65536),record=JSON.parse(raw.toString('utf8'));
 if(hash(raw)!==handoff.maintenanceRequestDigest||record.kind!=='windows-cloud-maintenance-request'||record.requestId!==handoff.maintenanceRequestId||record.stem!==handoff.stem||record.copyId!==handoff.copyId||record.drillId!==handoff.drillId||record.database?.database!=='hardware_pos_ars'||record.database?.databaseOid!==handoff.originalDatabaseOid||record.database?.systemIdentifier!==handoff.systemIdentifier||record.shutdownAuthorized!==false||record.startupAllowed!==false||record.operationalRecoveryAuthorized!==false)throw Error('Retained maintenance request differs.');
}
// Bind the stopped application release to the original installation without
// allowing a mutable selected pointer to change a prepared recovery target.
export function resolvePreparedCloudRelease(state,handoff,installationRaw){
 const control=join(state,'desktop-control'),installation=JSON.parse(installationRaw.toString('utf8').replace(/^\uFEFF/,'')).installation;
 const pointer=join(control,'installed-selected-release.json'),receipt=join(control,'installed-operational-release.json');
 const exists=p=>{try{lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
 const selected=exists(pointer),authorized=exists(receipt);
 if(selected!==authorized)throw Error('Cloud recovery selected release is incomplete.');
 if(handoff.release===undefined){
  if(selected)throw Error('Managed cloud recovery requires retained release binding.');
  return installation;
 }
 const r=handoff.release,p=r?.prior;
 const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
 if(!isAbsolute(r?.project||'')||typeof r.version!=='string'||!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(r.version)||!hex(r.serverDigest)||p?.activationAllowed!==false)throw Error('Invalid prepared cloud release binding.');
 if(!selected){
  if(p.mode!=='initial-installation'||p.receiptDigest!==null||p.pointerDigest!==null||!same(r.project,installation))throw Error('Initial cloud release binding differs.');
 }else{
  if(p.mode!=='managed-release'||!hex(p.receiptDigest)||!hex(p.pointerDigest)||!same(r.project,installation)&&!same(r.project,join(state,'prepared-releases',r.version)))throw Error('Managed cloud release binding differs.');
  const a=readBoundFile(pointer,65536),b=readBoundFile(receipt,65536);
  if(hash(a)!==p.pointerDigest||hash(b)!==p.receiptDigest)throw Error('Retained cloud release authorization changed.');
  const x=JSON.parse(a.toString('utf8').replace(/^\uFEFF/,'')),y=JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
  if(x.kind!=='installed-release-pointer'||x.activationAllowed!==false||y.kind!=='installed-cold-restart-authorization'||y.activationAllowed!==false||!same(x.project,r.project)||x.version!==r.version||x.serverDigest!==r.serverDigest||!same(y.release?.project,r.project)||y.release.version!==r.version||y.release.serverDigest!==r.serverDigest||y.release.digest!==x.digest||y.database?.databaseOid!==handoff.originalDatabaseOid||y.database?.systemIdentifier!==handoff.systemIdentifier)throw Error('Prepared selected cloud release differs.');
 }
 return r.project;
}
export async function prepareWindowsCloudRecoveryHold({state,recoveryId,signal,assertProtected,confirmation}={}){
 if(process.platform!=='win32'||!isAbsolute(state||'')||resolve(state).toLowerCase()!==state.toLowerCase()||!process.env.LOCALAPPDATA||state.toLowerCase()!==join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor').toLowerCase()||!signal||typeof assertProtected!=='function'||confirmation!=='PREPARE VERIFIED CLOUD ACTIVATION HOLD')throw Error('Protected Windows cloud recovery hold required.');
 windowsCloudCandidateNames(recoveryId);
 const control=join(state,'desktop-control'),parent=join(state,'cloud-recovery-rollback'),folder=join(parent,recoveryId);
 const check=async()=>{signal.throwIfAborted();if(await assertProtected()!==true)throw Error('Cloud recovery protection lost.');signal.throwIfAborted();};
 await check();
 for(const p of [state,control,parent,folder]){
  const st=await lstat(p);
  if(!st.isDirectory()||st.isSymbolicLink()||(await realpath(p)).toLowerCase()!==p.toLowerCase())throw Error('Invalid cloud recovery hold location.');
 }
 const path=join(folder,'cloud-candidate-handoff.json'),raw=readBoundFile(path,65536),record=JSON.parse(raw.toString('utf8'));
 validatePreparedCloudHandoff(record,recoveryId);
 verifyRetainedMaintenanceRequest(folder,record);
 for(const name of members)if(hash(readBoundFile(join(folder,name),65536))!==record.evidenceDigests[name])throw Error('Prepared recovery evidence changed.');
 const originalBinding=readBoundFile(join(control,'database-binding.json'),65536),originalRegistration=readBoundFile(join(state,'runtime-registration.json'),65536);
 if(hash(originalBinding)!==record.evidenceDigests['cloud-original-database-binding.json']||hash(originalRegistration)!==record.evidenceDigests['cloud-original-runtime-registration.json']||hash(readBoundFile(join(state,'installation-identity.json'),65536))!==record.installationDigest)throw Error('Original registration changed.');
 const releaseProject=resolvePreparedCloudRelease(state,record,readBoundFile(join(state,'installation-identity.json'),65536));
 const maintenanceRaw=readBoundFile(join(control,'maintenance.json'),8192),proofRaw=readBoundFile(join(control,'maintenance-shutdown.json'),8192);
 verifyFinalBackupBinding(releaseProject,JSON.parse(maintenanceRaw.toString('utf8').replace(/^\uFEFF/,'')),JSON.parse(proofRaw.toString('utf8').replace(/^\uFEFF/,'')));
 const maintenance=hash(maintenanceRaw).toUpperCase()+':'+hash(proofRaw).toUpperCase();
 if(maintenance!==record.maintenanceDigest||hash(readBoundFile(join(state,'runtime','.env.local'),65536)).toUpperCase()!==record.configDigest)throw Error('Recovery maintenance binding changed.');
 await check();
 if(!readBoundFile(path,65536).equals(raw))throw Error('Prepared handoff changed.');
 const hold={schema:1,kind:'windows-cloud-recovery-pending',phase:'prepared',recoveryId,handoffDigest:hash(raw),maintenanceDigest:record.maintenanceDigest,configDigest:record.configDigest,originalDatabaseOid:record.originalDatabaseOid,candidateDatabaseOid:record.candidateDatabaseOid,systemIdentifier:record.systemIdentifier,operationalRecoveryAuthorized:false,startupAllowed:false};
 const file=await open(join(control,'cloud-recovery-pending.json'),'wx',0o600);
 try{await file.writeFile(JSON.stringify(hold)+'\n');await file.sync();}finally{await file.close();}
 await check();return Object.freeze(hold);
}

// Reopen the durable handoff after process interruption. Original/candidate
// bytes, maintenance proof and immutable evidence must still match; a marker
// alone never authorizes an SQL change. Accept only known registration states.
export function readWindowsCloudRecoveryEvidence(state,recoveryId){
 return readRecoveryEvidence(state,recoveryId,false);
}
// Only closure inspection can read archived markers. The ordinary hold
// reader and private startup authorization always require the live markers.
export function readArchivedWindowsCloudRecoveryEvidence(state,recoveryId){
 return readRecoveryEvidence(state,recoveryId,true);
}
const closureMarkers=['maintenance-shutdown.json','maintenance.json','cloud-recovery-pending.json'];
function archivedMarkers(control,folder){
 const live=[],raw={};
 for(const name of closureMarkers){
  const limit=name==='cloud-recovery-pending.json'?65536:8192;
  const saved=readBoundFile(join(folder,'restart-archived-'+name),limit);
  const file=join(control,name);
  let present;
  try{lstatSync(file);present=true;}catch(e){if(e.code!=='ENOENT')throw e;present=false;}
  if(present&&!readBoundFile(file,limit).equals(saved))throw Error('Live recovery marker differs from archive.');
  live.push(present);raw[name]=saved;
 }
 // Only prefixes of the removal order are legal, global hold last.
 if(live.some((v,i)=>v&&live.slice(i+1).some(x=>!x)))throw Error('Recovery marker removal order differs.');
 return {raw,live};
}
function readRecoveryEvidence(state,recoveryId,archived){
 windowsCloudCandidateNames(recoveryId);
 if(!isAbsolute(state||'')||resolve(state)!==state)throw Error('Managed cloud recovery state required.');
 const control=join(state,'desktop-control'),folder=join(state,'cloud-recovery-rollback',recoveryId);
 const holdPath=join(control,'cloud-recovery-pending.json'),handoffPath=join(folder,'cloud-candidate-handoff.json');
 const markerState=archived?archivedMarkers(control,folder):null;
 const holdRaw=archived?markerState.raw['cloud-recovery-pending.json']:readBoundFile(holdPath,65536),handoffRaw=readBoundFile(handoffPath,65536);
 const parse=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
 const hold=parse(holdRaw),handoff=parse(handoffRaw);
 validatePreparedCloudHandoff(handoff,recoveryId);
 verifyRetainedMaintenanceRequest(folder,handoff);
 const expected={schema:1,kind:'windows-cloud-recovery-pending',phase:'prepared',recoveryId,handoffDigest:hash(handoffRaw),maintenanceDigest:handoff.maintenanceDigest,configDigest:handoff.configDigest,originalDatabaseOid:handoff.originalDatabaseOid,candidateDatabaseOid:handoff.candidateDatabaseOid,systemIdentifier:handoff.systemIdentifier,operationalRecoveryAuthorized:false,startupAllowed:false};
 if(!isDeepStrictEqual(hold,expected))throw Error('Durable cloud recovery hold differs from prepared handoff.');
 const retained=Object.fromEntries(members.map(n=>[n,readBoundFile(join(folder,n),65536)]));
 for(const n of members)if(hash(retained[n])!==handoff.evidenceDigests[n])throw Error('Retained cloud recovery evidence changed.');
 const installationRaw=readBoundFile(join(state,'installation-identity.json'),65536);
 const pair=prepareWindowsCloudRegistrationPair({bindingRaw:retained['cloud-original-database-binding.json'],registrationRaw:retained['cloud-original-runtime-registration.json'],installationRaw,previousOid:handoff.originalDatabaseOid,candidateOid:handoff.candidateDatabaseOid});
 if(pair.installationDigest!==handoff.installationDigest||!pair.candidate.binding.equals(retained['cloud-candidate-database-binding.json'])||!pair.candidate.registration.equals(retained['cloud-candidate-runtime-registration.json']))throw Error('Retained replacement registration differs.');
 const registrationSelection=classifyWindowsCloudRegistration({bindingRaw:readBoundFile(join(control,'database-binding.json'),65536),registrationRaw:readBoundFile(join(state,'runtime-registration.json'),65536),installationRaw,pair});
 const maintenance=archived?markerState.raw['maintenance.json']:readBoundFile(join(control,'maintenance.json'),8192),proof=archived?markerState.raw['maintenance-shutdown.json']:readBoundFile(join(control,'maintenance-shutdown.json'),8192);
 const releaseProject=resolvePreparedCloudRelease(state,handoff,installationRaw);
 verifyFinalBackupBinding(releaseProject,parse(maintenance),parse(proof));
 const configRaw=readBoundFile(join(state,'runtime','.env.local'),65536);
 if(hash(maintenance).toUpperCase()+':'+hash(proof).toUpperCase()!==hold.maintenanceDigest||hash(configRaw).toUpperCase()!==hold.configDigest)throw Error('Recovery maintenance or configuration changed.');
 const rollback=parse(retained['cloud-recovery-maintenance-binding.json']),candidate=parse(retained['cloud-candidate-verified.json']),admission=parse(retained['cloud-recovery-cutover-admission.json']);
 if(rollback.kind!=='cloud-recovery-protected-rollback-observation'||admission.kind!=='windows-cloud-cutover-admission'||candidate.kind!=='cloud-restored-candidate-observation'||[rollback,candidate,admission].some(x=>x.copyId!==handoff.copyId||x.drillId!==handoff.drillId||x.operationalRecoveryAuthorized!==false)||rollback.stem!==handoff.stem||admission.stem!==handoff.stem||candidate.recoveryId!==recoveryId||!isDeepStrictEqual(candidate.names,handoff.names)||candidate.connectionsDisabled!==true||candidate.startupAllowed!==false||candidate.originalDatabaseOid!==handoff.originalDatabaseOid||candidate.database?.database!==handoff.names.candidate||candidate.database.databaseOid!==handoff.candidateDatabaseOid||candidate.database.systemIdentifier!==handoff.systemIdentifier||admission.database?.database!==handoff.names.active||admission.database.databaseOid!==handoff.originalDatabaseOid||admission.database.systemIdentifier!==handoff.systemIdentifier||!isDeepStrictEqual(admission.sourceEvidence,candidate.sourceEvidence))throw Error('Retained database observations disagree.');
 if((archived?!isDeepStrictEqual(archivedMarkers(control,folder),markerState):!readBoundFile(holdPath,65536).equals(holdRaw))||!readBoundFile(handoffPath,65536).equals(handoffRaw))throw Error('Recovery hold changed during observation.');
 return {hold,handoff,holdDigest:hash(holdRaw),folder,pair,registrationSelection,rollback,candidate,admission,...(archived?{markerPresence:Object.fromEntries(closureMarkers.map((n,i)=>[n,markerState.live[i]]))}:{})};
}
export async function captureWindowsCloudRecoveryProtection({state,recoveryId,signal,assertNativeStopped}={}){
 if(process.platform!=='win32'||!process.env.LOCALAPPDATA||typeof state!=='string'||state.toLowerCase()!==join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor').toLowerCase()||!signal||typeof assertNativeStopped!=='function')throw Error('Native Windows recovery protection required.');
 const inspect=async()=>{
  signal.throwIfAborted();
  if(await assertNativeStopped()!==true)throw Error('Native recovery mutex or shutdown proof lost.');
  const evidence=readWindowsCloudRecoveryEvidence(state,recoveryId);
  if(await assertNativeStopped()!==true)throw Error('Native recovery mutex or shutdown proof lost.');
  signal.throwIfAborted();return evidence;
 };
 const initial=await inspect();
 const assertActive=async()=>{
  const current=await inspect();
  if(current.holdDigest!==initial.holdDigest||!isDeepStrictEqual(current.handoff,initial.handoff)||!isDeepStrictEqual(current.pair,initial.pair))throw Error('Recovery protection binding changed.');
  return true;
 };
 // The registration state may change only through the dedicated switch.
 // No operational startup or mutation authority is returned here.
 return Object.freeze({signal,holdDigest:initial.holdDigest,assertActive,observe:inspect,operationalRecoveryAuthorized:false,startupAllowed:false});
}
