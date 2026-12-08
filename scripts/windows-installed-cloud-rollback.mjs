// Installed Windows cloud recovery rollback preparation only.
// Caller owns the launcher mutex and has verified ordinary graceful shutdown.
// Never removes maintenance markers, writes business records or activates a restore.
import pg from 'pg';
import dotenv from 'dotenv';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve,dirname,basename,isAbsolute} from 'node:path';
import {lstat,realpath,readdir,open} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {readCloudFinalBackupBinding,readBoundFile} from './windows-final-backup-binding.mjs';
import {createHash} from 'node:crypto';
import {resolveWindowsMaintenanceDatabase} from './windows-maintenance-database-config.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {prepareProtectedCloudRollback} from './cloud-recovery-protected-rollback.mjs';
import {stageCloudRecoveryUploads} from './cloud-recovery-stage-uploads.mjs';
import {observeWindowsCloudCutoverAdmission} from './windows-cloud-cutover-admission.mjs';
import {stageWindowsCloudCandidate,windowsCloudCandidateNames} from './windows-cloud-candidate-stage.mjs';
import {prepareWindowsCloudRegistrationPair} from './windows-cloud-registration-pair.mjs';
import {validateInstalledDatabaseBinding} from './installed-database-host.mjs';
import {reviewCurrentWindowsMaintenanceInstallation} from './windows-maintenance-current-identity.mjs';
import {readCloudMaintenanceRequest,claimCloudMaintenanceRequest} from './cloud-recovery-maintenance-request.mjs';
const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
export function assertCloudRollbackLocation(state,destination){
 if(!isAbsolute(state)||!isAbsolute(destination)||!same(resolve(destination),destination)||!same(dirname(destination),join(state,'cloud-recovery-rollback'))||!uuid(basename(destination)))throw Error('Managed cloud rollback directory required.');
}
async function plainDirectory(p){
 const st=await lstat(p);
 if(!st.isDirectory()||st.isSymbolicLink()||!same(await realpath(p),p))throw Error('Invalid managed cloud rollback directory.');
}
export async function runInstalledCloudRollbackPreparation({root,destination,maintenanceDigest,configDigest,stem,id,drillId,signal,stageCandidate=false,requestId,requestDigest}={}){
 if(typeof stageCandidate!=='boolean'||process.platform!=='win32'||!signal||signal.aborted||!isAbsolute(process.env.LOCALAPPDATA||'')||['ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'].some(k=>process.env[k]!==undefined)||!uuid(id)||!uuid(drillId))throw Error('Unsupported installed cloud recovery request.');
 const state=join(process.env.LOCALAPPDATA,'RS Nextward','ARS Distributor'),control=join(state,'desktop-control'),loc={platform:'win32',state,control,runtime:join(state,'runtime')};
 assertCloudRollbackLocation(state,destination);
 for(const p of [root,state,control,dirname(destination),destination])await plainDirectory(p);
 if((await readdir(destination)).length)throw Error('Retained recovery evidence must not be overwritten.');
 const checkSignal=async()=>{signal.throwIfAborted();return true;};
 const initial=await readCloudFinalBackupBinding(root,loc,maintenanceDigest,configDigest,checkSignal);
 if(initial.runtimeBinding.mode!=='permanent')throw Error('Registered permanent Windows runtime required.');
 const registrationPaths={binding:join(control,'database-binding.json'),registration:join(state,'runtime-registration.json'),installation:join(state,'installation-identity.json')};
 const original=Object.fromEntries(Object.entries(registrationPaths).map(([k,p])=>[k,readBoundFile(p,65536)]));
 const digest=raw=>createHash('sha256').update(raw).digest('hex');
 if(digest(original.registration)!==initial.runtimeBinding.registrationDigest||digest(original.installation)!==initial.runtimeBinding.installationIdentityDigest)throw Error('Registered runtime identity changed.');
 const registered=validateInstalledDatabaseBinding('win32',JSON.parse(original.binding.toString('utf8').replace(/^\uFEFF/,'')));
 const installation=await reviewCurrentWindowsMaintenanceInstallation(root);
 const config=resolveWindowsMaintenanceDatabase(dotenv.parse(initial.configRaw));
 if(config.database!=='hardware_pos_ars')throw Error('Installed ARS database required.');
 const backupRoot=join(initial.runtimeBinding.runtime,'backups'),uploadsRoot=join(initial.runtimeBinding.runtime,'uploads');
 await plainDirectory(backupRoot);
 await plainDirectory(uploadsRoot);
 const requestDatabase={database:registered.database,systemIdentifier:registered.systemIdentifier,databaseOid:registered.databaseOid};
 if((requestId===undefined)!==(requestDigest===undefined)||requestDigest!==undefined&&!/^[a-f0-9]{64}$/.test(requestDigest))throw Error('Exact reviewed request digest required.');
 const request=requestId===undefined?null:await readCloudMaintenanceRequest(backupRoot,requestId,requestDatabase);
 if(request&&(!stageCandidate||request.stem!==stem||request.copyId!==id||request.drillId!==drillId||request.requestDigest!==requestDigest))throw Error('Selected recovery request differs.');
 const check=async()=>{
  signal.throwIfAborted();
  const bound=await readCloudFinalBackupBinding(root,loc,maintenanceDigest,configDigest,checkSignal);
  if(!isDeepStrictEqual(initial.release,bound.release)||!isDeepStrictEqual(initial.runtimeBinding,bound.runtimeBinding)||Object.entries(registrationPaths).some(([k,p])=>!readBoundFile(p,65536).equals(original[k])))throw Error('Recovery runtime changed.');
  const current=await reviewCurrentWindowsMaintenanceInstallation(root);
  for(const key of ['installation','desktopSid','identityDigest','manifestDigest','executable','sha256'])if(current[key]!==installation[key])throw Error('Recovery installation changed.');
  const entries=await readdir(control);
  if(entries.some(n=>/^(?:instance\.json|activation\.json|handoff-pending\.json|cloud-recovery-pending\.json|installed-update-pending\.json|runtime-switch|switch-journal|repair-interrupted\.json|runtime-activation-interrupted\.json|runtime-migration-interrupted\.json|runtime-active\.json|runtime-previous\.json|runtime-failed-candidate\.json|release-selection\.json|journal-history-|handoff-stage-|handoff-closure)/i.test(n)))throw Error('Unrelated installed lifecycle evidence blocks cloud recovery.');
  signal.throwIfAborted();
 };
 await check();
 const client=new pg.Client(config.connection);
 return withMaintenanceSession(client,config.database,session=>withMaintenanceTableFence(client,session,async fence=>{
  const combined=AbortSignal.any([signal,fence.signal]);
  const scope=Object.freeze({owner:fence.owner,signal:combined,assertActive:async()=>{combined.throwIfAborted();await fence.assertActive();await check();await fence.assertActive();combined.throwIfAborted();}});
  await scope.assertActive();
  if(request){
   const current=await readCloudMaintenanceRequest(backupRoot,requestId,requestDatabase);
   if(!isDeepStrictEqual(current,request))throw Error('Recovery request changed before protected preparation.');
   await claimCloudMaintenanceRequest(backupRoot,request,basename(destination),scope.assertActive);
   const {requestDigest,...requestRecord}=request;
   const raw=Buffer.from(JSON.stringify(requestRecord)+'\n');
   if(digest(raw)!==requestDigest)throw Error('Retained maintenance request digest differs.');
   const retained=await open(join(destination,'cloud-maintenance-request.json'),'wx',0o600);
   try{await retained.writeFile(raw);await retained.sync();}finally{await retained.close();}
  }
  await scope.assertActive();
  const observation=await prepareProtectedCloudRollback(client,scope,{root,backupRoot,uploadsRoot,destination,stem,id,drillId});
  await scope.assertActive();
  const stagedUploads=await stageCloudRecoveryUploads(scope,{backupRoot,destination,stem,id,drillId});
  await scope.assertActive();
  const record={...observation,stagedUploads,maintenanceDigest,configDigest,sharedProtectionScopeObserved:true,operationalRecoveryAuthorized:false,finalRollbackBackupVerified:false,continuousExclusionVerified:false};
  const evidence=await open(join(destination,'cloud-recovery-maintenance-binding.json'),'wx',0o600);
  try{await evidence.writeFile(JSON.stringify(record)+'\n');await evidence.sync();}finally{await evidence.close();}
  await scope.assertActive();
  // Optional candidate staging requires explicit native operator approval.
  // It runs before final admission, while the original database and files
  // remain protected by the same maintenance session.
  const candidate=stageCandidate?await stageWindowsCloudCandidate(scope,{destination,backupRoot,stem,id,drillId,registered,connection:config.connection}):null;
  await scope.assertActive();
  const admission=await observeWindowsCloudCutoverAdmission(client,scope,{destination,backupRoot,uploadsRoot,maintenanceDigest,configDigest});
  for(const key of ['database','databaseOid','systemIdentifier'])if(admission.database[key]!==registered[key])throw Error('Registered database identity differs from recovery target.');
  const admitted=await open(join(destination,'cloud-recovery-cutover-admission.json'),'wx',0o600);
  try{await admitted.writeFile(JSON.stringify(admission)+'\n');await admitted.sync();}finally{await admitted.close();}
  await scope.assertActive();
  if(!candidate)return Object.freeze({...record,cutoverAdmissionObserved:true});
  const recoveryId=basename(destination),names=windowsCloudCandidateNames(recoveryId);
  if(candidate.kind!=='cloud-restored-candidate-observation'||candidate.recoveryId!==recoveryId||candidate.copyId!==id||candidate.drillId!==drillId||!isDeepStrictEqual(candidate.names,names)||candidate.originalDatabaseOid!==registered.databaseOid||candidate.database?.database!==names.candidate||candidate.database.systemIdentifier!==registered.systemIdentifier||candidate.connectionsDisabled!==true||candidate.startupAllowed!==false||candidate.operationalRecoveryAuthorized!==false||!isDeepStrictEqual(candidate.sourceEvidence,admission.sourceEvidence))throw Error('Candidate and rollback observations disagree.');
  const pair=prepareWindowsCloudRegistrationPair({bindingRaw:original.binding,registrationRaw:original.registration,installationRaw:original.installation,previousOid:registered.databaseOid,candidateOid:candidate.database.databaseOid});
  const members={
   'cloud-original-database-binding.json':pair.previous.binding,
   'cloud-original-runtime-registration.json':pair.previous.registration,
   'cloud-candidate-database-binding.json':pair.candidate.binding,
   'cloud-candidate-runtime-registration.json':pair.candidate.registration
  };
  for(const [name,raw] of Object.entries(members)){
   await scope.assertActive();
   const file=await open(join(destination,name),'wx',0o600);
   try{await file.writeFile(raw);await file.sync();}finally{await file.close();}
  }
  const evidenceNames=['cloud-recovery-protected-rollback.json','cloud-recovery-maintenance-binding.json','cloud-recovery-cutover-admission.json','cloud-candidate-intent.json','cloud-candidate-created.json','cloud-candidate-verified.json',...Object.keys(members)];
  const evidenceDigests=Object.fromEntries(evidenceNames.map(name=>[name,digest(readBoundFile(join(destination,name),65536))]));
  for(const [name,raw] of Object.entries(members))if(evidenceDigests[name]!==digest(raw))throw Error('Retained registration pair differs.');
  await scope.assertActive();
  const handoff={schema:1,kind:'windows-cloud-prepared-candidate',recoveryId,copyId:id,drillId,stem,names,originalDatabaseOid:registered.databaseOid,candidateDatabaseOid:pair.candidateOid,systemIdentifier:registered.systemIdentifier,installationDigest:pair.installationDigest,release:initial.release,...(request?{maintenanceRequestId:request.requestId,maintenanceRequestDigest:request.requestDigest}:{}),maintenanceDigest,configDigest,evidenceDigests,connectionsDisabled:true,originalPreserved:true,operationalRecoveryAuthorized:false,startupAllowed:false,continuousExclusionVerified:false};
  const prepared=await open(join(destination,'cloud-candidate-handoff.json'),'wx',0o600);
  try{await prepared.writeFile(JSON.stringify(handoff)+'\n');await prepared.sync();}finally{await prepared.close();}
  await scope.assertActive();
  return Object.freeze({...record,cutoverAdmissionObserved:true,candidateStaged:true,candidateDatabaseOid:pair.candidateOid,registrationPairRetained:true,startupAllowed:false});
 }));
}
async function main(){
 if(![8,9,11].includes(process.argv.length)||process.argv.length>=9&&process.argv[8]!=='stage-verified-candidate'||process.argv.length===11&&(!uuid(process.argv[9])||!/^[a-f0-9]{64}$/.test(process.argv[10])))throw Error('Invalid cloud rollback preparation request.');
 const [destination,maintenanceDigest,configDigest,stem,id,drillId,mode,requestId,requestDigest]=process.argv.slice(2);
 const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const controller=new AbortController(),interrupt=()=>controller.abort();
 process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
 try{
  const result=await runInstalledCloudRollbackPreparation({root,destination,maintenanceDigest,configDigest,stem,id,drillId,signal:controller.signal,stageCandidate:mode==='stage-verified-candidate',requestId,requestDigest});
  controller.signal.throwIfAborted();
  console.log('ARS_CLOUD_ROLLBACK='+JSON.stringify(result));
 }finally{process.off('SIGINT',interrupt);process.off('SIGTERM',interrupt);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Protected cloud rollback preparation failed. Maintenance evidence retained; no restoration authorized.');process.exitCode=1;});
