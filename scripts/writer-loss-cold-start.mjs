// Incident-specific cold-start authorization. No fallback to an unverified
// startup. The compiled recovery policy gates both creation and consumption.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {validClosureInventory} from './writer-loss-closure.mjs';
import {assertRetainedRecoveryPreflight} from './writer-loss-protected-startup.mjs';
import {assertMaintenanceOwner} from './database-handoff-gate.mjs';
import {validRecoveryWriter,sameRecoveryWriter} from './recovery-writer-identity.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertRecoveryDatabaseIdle} from './recovery-activity-check.mjs';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,compareRecoveryCatalog,validRecoveryCatalog,fingerprintRecoveryUploads,compareRecoveryUploads,validRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {verifyInstalledRelease} from './verify-installed-release-readiness.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker,interruptedReadinessLaunchEnabled,interruptedOperationalReleaseEnabled} from './writer-loss-closure-policy.mjs';
import {matchesConfiguredArchivedSupportReview,supportBackupInventoryDigest,interruptedContinuationRequestDigest,verifyConfiguredInterruptedContinuation,makeInterruptedReviewReceipt,verifyConfiguredInterruptedHydration,verifyConfiguredRestartPreparation} from './writer-loss-support-approval.mjs';
import {classifyInterruptedContinuation,interruptedPlanDigest} from './interrupted-continuation-plan.mjs';
import {processDefinitelyAbsent} from './installed-process-recovery.mjs';
import {makeOperationalApprovalRequest,operationalRequestDigest,operationalRequestMatchesObservation,verifyConfiguredOperationalApproval} from './recovery-operational-approval.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&(process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b);
const dbKeys=['database','systemIdentifier','databaseOid'];
const coldName='.ars-writer-cold-start.json',pendingName='.ars-writer-restart-pending.json';
const otherMarkers=['.ars-support-review.json','.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json',pendingName];
function exists(p){try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
const stable=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
function read(p,max=65536){
 const st=fs.lstatSync(p);
 if(!path.isAbsolute(p)||!same(fs.realpathSync(p),p)||!st.isFile()||st.size<1||st.size>max)throw Error('Invalid cold-start evidence.');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
 try{const raw=fs.readFileSync(fd);if(raw.length!==st.size||!stable(st,fs.fstatSync(fd))||!stable(st,fs.lstatSync(p)))throw Error('Cold-start evidence changed.');return {raw,digest:hash(raw),record:()=>JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''))};}finally{fs.closeSync(fd);}
}
function syncDir(p){if(process.platform!=='win32'){const fd=fs.openSync(p,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}}
function retain(p,raw){
 const fd=fs.openSync(p,'wx',0o600);
 try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 syncDir(path.dirname(p));if(!read(p).raw.equals(raw))throw Error('Cold-start evidence not retained.');
}
const bytes=r=>Buffer.from(JSON.stringify(r)+'\n');
const policy=()=>{if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);};
export function matchesColdStart(c,a,p){
 const catalogBound=c?.recoveryCatalog===undefined&&p?.recoveryCatalog===undefined||validRecoveryCatalog(c?.recoveryCatalog)&&validRecoveryCatalog(p?.recoveryCatalog)&&c.recoveryCatalog.profile===undefined&&p.recoveryCatalog.profile===undefined&&compareRecoveryCatalog(p.recoveryCatalog,c.recoveryCatalog)==='matched';
 const uploadsBound=c?.recoveryUploads===undefined&&p?.recoveryUploads===undefined||validRecoveryUploads(c?.recoveryUploads)&&validRecoveryUploads(p?.recoveryUploads)&&compareRecoveryUploads(p.recoveryUploads,c.recoveryUploads)==='matched';
 return uploadsBound&&catalogBound&& c?.schema===1&&c.kind==='writer-loss-cold-start'&&c.businessTrafficAllowed===false&&c.operationalReady===false&&c.incidentDigest===a?.binding?.incidentDigest&&c.releaseDigest===a.binding.releaseDigest&&c.serverDigest===a.serverDigest&&c.version===a.version&&same(c.project,a.project)&&c.authorizationDigest===p?.authorizationDigest&&c.pendingDigest===p.pendingDigest&&c.reviewDigest===p.reviewDigest&&c.attemptDigest===p.attemptDigest&&c.tableSetDigest===p.tableSetDigest&&c.tableCount===p.tableCount&&Number.isSafeInteger(c.tableCount)&&c.tableCount>0&&c.backupInventoryDigest===a.binding.finalBackupDigest&&dbKeys.every(k=>c.database?.[k]===a.binding.database[k]&&c.database[k]===p.database?.[k])&&p.kind==='writer-loss-operational-activation-prepared'&&p.incidentDigest===c.incidentDigest&&p.release?.digest===c.releaseDigest&&p.release?.serverDigest===c.serverDigest&&p.release?.version===c.version&&same(p.release?.project,c.project)&&p.childExited===true&&p.writerReclaimed===true&&p.operationalReady===false&&p.startupAllowed===false&&p.recoveryAllowed===false&&[c.incidentDigest,c.releaseDigest,c.serverDigest,c.authorizationDigest,c.pendingDigest,c.reviewDigest,c.attemptDigest,c.tableSetDigest,c.backupInventoryDigest,c.preparedDigest,c.configurationDigest,c.databaseBindingDigest].every(hex);
}
export async function authorizeRecoveryColdStart(loc,pending,authorization,prepared,scope,assertProtected){
 policy();
 const check=async()=>{if(scope.signal.aborted||await scope.assertActive()!==true||await assertProtected()!==true||scope.signal.aborted)throw Error('Cold-start protection lost.');};
 await check();pending.assertCurrent();
 const a=pending.record,p=read(path.join(pending.folder,'operational-activation-prepared.json')),marker=path.join(loc.runtime,pendingName),saved=read(marker);
 if(authorization.authorizationDigest!==prepared.authorizationDigest||saved.digest!==pending.pendingDigest||!p.raw.equals(bytes(prepared)))throw Error('Prepared authorization changed.');
 const cold={schema:1,kind:'writer-loss-cold-start',incidentDigest:authorization.incidentDigest,authorizationDigest:authorization.authorizationDigest,pendingDigest:saved.digest,preparedDigest:p.digest,releaseDigest:a.binding.releaseDigest,serverDigest:a.serverDigest,project:a.project,version:a.version,database:a.binding.database,reviewDigest:prepared.reviewDigest,attemptDigest:prepared.attemptDigest,tableSetDigest:prepared.tableSetDigest,tableCount:prepared.tableCount,recoveryCatalog:prepared.recoveryCatalog,recoveryUploads:prepared.recoveryUploads,backupInventoryDigest:a.binding.finalBackupDigest,configurationDigest:read(path.join(loc.runtime,'.env.local')).digest,databaseBindingDigest:read(path.join(loc.control,'database-binding.json')).digest,businessTrafficAllowed:false,operationalReady:false};
 if(!validRecoveryUploads(cold.recoveryUploads)||!validRecoveryCatalog(cold.recoveryCatalog)||!matchesColdStart(cold,a,prepared))throw Error('Invalid cold-start binding.');
 retain(path.join(pending.folder,'archived-restart-pending.json'),saved.raw);
 const live=path.join(loc.runtime,coldName),raw=bytes(cold);
 retain(live,raw);
 await check();pending.assertCurrent();
 if(!read(live).raw.equals(raw)||!read(marker).raw.equals(saved.raw)||read(path.join(pending.folder,'operational-activation-prepared.json')).digest!==p.digest)throw Error('Cold-start marker changed.');
 fs.unlinkSync(marker);syncDir(loc.runtime);
 return {coldStartAuthorizationDigest:hash(raw),operationalReady:false};
}
function snapshot(loc){
 const marker=path.join(loc.runtime,coldName),saved=read(marker),c=saved.record();
 if(otherMarkers.some(n=>exists(path.join(loc.runtime,n)))||!hex(c.incidentDigest)||!hex(c.authorizationDigest)||!hex(c.attemptDigest))throw Error('Unresolved recovery evidence.');
 const folder=path.join(loc.runtime,'writer-loss-closed',c.incidentDigest),a=read(path.join(folder,'restart-authorization.json')),p=read(path.join(folder,'operational-activation-prepared.json')),archived=read(path.join(folder,'archived-restart-pending.json'));
 if(a.digest!==c.authorizationDigest||p.digest!==c.preparedDigest||archived.digest!==c.pendingDigest||!matchesColdStart(c,a.record(),p.record())||read(path.join(loc.runtime,'.env.local')).digest!==c.configurationDigest||read(path.join(loc.control,'database-binding.json')).digest!==c.databaseBindingDigest)throw Error('Cold-start authorization changed.');
 const ar=a.record(),decision=read(path.join(folder,'closure-decision.json'));
 if(decision.digest!==ar.decisionDigest||decision.record().kind!=='writer-loss-closure-decision')throw Error('Closure decision changed.');
 const files=decision.record().files;
 if(!validClosureInventory(ar.binding,files)||Object.entries(files).some(([n,d])=>!/^\.ars-[a-z-]+\.json$/.test(n)||!hex(d)||read(path.join(folder,n)).digest!==d))throw Error('Archived incident changed.');
 if(ar.binding.reviewMode==='signed-support'){
  const review=read(path.join(folder,'.ars-support-review.json'));
  if(review.digest!==ar.binding.reviewDigest||!matchesConfiguredArchivedSupportReview(review.record(),ar.binding,decision.record()))throw Error('Archived signed support approval differs.');
 }
 const ref=ar.protectedReview;
 if(!ref||!/^protected-review-[a-f0-9-]{36}\.json$/.test(ref.name??'')||ref.digest!==c.reviewDigest||read(path.join(loc.runtime,'writer-loss-evidence',c.incidentDigest,ref.name)).digest!==c.reviewDigest)throw Error('Review observation changed.');
 const prepared=p.record();
 if(prepared.schema!==1||prepared.backupInventoryDigest!==c.backupInventoryDigest||!hex(prepared.preflightDigest))throw Error('Prepared preflight evidence differs.');
 assertRetainedRecoveryPreflight(loc,folder,{authorization:ar,authorizationDigest:c.authorizationDigest,pendingDigest:c.pendingDigest,attemptDigest:c.attemptDigest,preflightDigest:prepared.preflightDigest});
 return {marker,saved,c,folder};
}
// Release resolution is not activation. The retained marker is validated
// even when a verified initialization attempt is already underway.
export function inspectRecoveryColdRelease(loc,authorizationDigest){
 policy();
 const s=snapshot(loc);
 if(!hex(authorizationDigest)||s.c.authorizationDigest!==authorizationDigest||read(path.join(s.c.project,'dist','server.cjs'),256*1024*1024).digest!==s.c.serverDigest)throw Error('Cold-start release binding differs.');
 return Object.freeze({project:s.c.project,version:s.c.version,digest:s.c.releaseDigest,serverDigest:s.c.serverDigest,database:s.c.database,runtime:loc.runtime});
}
export function assertUnattemptedColdLaunch(loc,authorizationDigest){
 policy();
 const s=snapshot(loc);
 if(!hex(authorizationDigest)||s.c.authorizationDigest!==authorizationDigest||['cold-start-attempt.json','cold-start-initialized.json','restart-result.json'].some(n=>exists(path.join(s.folder,n)))||stageInventory(s.folder).length||intentInventory(s.folder).length||read(path.join(s.c.project,'dist','server.cjs'),256*1024*1024).digest!==s.c.serverDigest)throw Error('Cold launch is not eligible.');
 return true;
}
const recoveryStageCount=21;
const stageName=n=>'cold-start-stage-'+String(n).padStart(2,'0')+'.json';
const stageInventory=folder=>fs.readdirSync(folder).filter(n=>n.startsWith('cold-start-stage-')).sort();
const intentName=n=>'cold-start-intent-'+String(n).padStart(2,'0')+'.json';
const intentInventory=folder=>fs.readdirSync(folder).filter(n=>n.startsWith('cold-start-intent-')).sort();
const journalVersion=2;
const transactionReceiptVersion=2;
const schemaStageCount=21;
const receiptLimit=version=>version===1?20:version===transactionReceiptVersion?schemaStageCount:0;
// Diagnostic checkpoints only. Never evidence that a later stage did not commit.
export function inspectColdStageProgress(folder,{coldDigest,attemptDigest,pid,journal=1}){
 if(![1,journalVersion].includes(journal))throw Error('Unsupported recovery journal.');
 if(!hex(coldDigest)||!hex(attemptDigest)||!Number.isSafeInteger(pid)||pid<1)throw Error('Invalid stage binding.');
 const names=stageInventory(folder),intents=intentInventory(folder);
 if(names.length>recoveryStageCount||intents.length>recoveryStageCount||journal===1&&intents.length||journal===journalVersion&&(intents.length<names.length||intents.length>names.length+1))throw Error('Invalid stage inventory.');
 if(intents.some((name,i)=>name!==intentName(i+1)))throw Error('Noncontiguous intent evidence.');
 let previous=attemptDigest;
 const observed=[];
 const observeIntent=(n,prior)=>{
  const name=intentName(n),saved=read(path.join(folder,name)),v=saved.record();
  if(v?.schema!==1||v.kind!=='writer-loss-cold-start-intent'||v.coldStartDigest!==coldDigest||v.attemptDigest!==attemptDigest||v.previousDigest!==prior||v.processId!==pid||v.stage!==n||v.stageCount!==recoveryStageCount||v.businessTrafficAllowed!==false||typeof v.recordedAt!=='string'||!Number.isFinite(Date.parse(v.recordedAt)))throw Error('Invalid stage intent evidence.');
  observed.push({name,digest:saved.digest});return saved.digest;
 };
 for(let j=0;j<names.length;j++){
  const n=j+1,name=stageName(n);
  if(names[j]!==name)throw Error('Noncontiguous stage evidence.');
  const saved=read(path.join(folder,name)),v=saved.record();
  if(v?.schema!==1||v.kind!=='writer-loss-cold-start-stage'||v.coldStartDigest!==coldDigest||v.attemptDigest!==attemptDigest||v.previousDigest!==previous||v.processId!==pid||v.stage!==n||v.stageCount!==recoveryStageCount||v.businessTrafficAllowed!==false||!Number.isFinite(Date.parse(v.recordedAt)))throw Error('Invalid stage evidence.');
  if(journal===journalVersion&&v.intentDigest!==observeIntent(n,previous))throw Error('Stage completion intent differs.');
  if(journal===1&&v.intentDigest!==undefined)throw Error('Unexpected legacy stage intent.');
  observed.push({name,digest:saved.digest});previous=saved.digest;
 }
 const pendingStage=intents.length>names.length?names.length+1:null;
 const pendingIntentDigest=pendingStage?observeIntent(pendingStage,previous):null;
 if(JSON.stringify(stageInventory(folder))!==JSON.stringify(names)||JSON.stringify(intentInventory(folder))!==JSON.stringify(intents)||observed.some(v=>read(path.join(folder,v.name)).digest!==v.digest))throw Error('Stage evidence changed.');
 return {recordedStages:names.length,totalStages:recoveryStageCount,lastDigest:previous,...(journal===journalVersion?{journal,pendingStage,pendingIntentDigest}: {})};
}
// Completion must bind every checkpoint to the initialized record.
export function assertCompletedColdStageChain(folder,a,i,binding){
 if(a?.stageCount!==recoveryStageCount||i?.stageCount!==recoveryStageCount||!hex(i.lastStageDigest))throw Error('Recovery initialization checkpoint binding missing.');
 const progress=inspectColdStageProgress(folder,{...binding,journal:a.journalVersion??1});
 if(a.journalVersion!==i.journalVersion||a.transactionReceiptVersion!==i.transactionReceiptVersion||receiptLimit(a.transactionReceiptVersion)>0&&!hex(i.schemaReceiptDigest)||progress.pendingStage||progress.recordedStages!==recoveryStageCount||progress.lastDigest!==i.lastStageDigest)throw Error('Recovery initialization checkpoint binding differs.');
 return progress;
}
export function captureRecoveryColdStart(loc,{project,runtime,version,serverPath,pid,restartPreparationDigest=undefined}){
 const marker=path.join(loc.runtime,coldName);
 if(!exists(marker)){if(restartPreparationDigest!==undefined)throw Error('Readiness-only restart requires retained recovery marker.');return null;}
 policy();
 const s=snapshot(loc),c=s.c;
 if(!same(fs.realpathSync(project),c.project)||version!==c.version||!same(serverPath,path.join(c.project,'dist','server.cjs'))||read(serverPath,256*1024*1024).digest!==c.serverDigest||!Number.isSafeInteger(pid)||pid<1)throw Error('Cold-start executable differs.');
 if(!same(fs.realpathSync(runtime),loc.runtime)&&(loc.platform!=='linux'||['.env.local','uploads','backups'].some(n=>!same(fs.realpathSync(path.join(project,n)),path.join(loc.runtime,n)))))throw Error('Cold-start runtime differs.');
 if(restartPreparationDigest!==undefined)return captureReadinessOnlyRestart(loc,s,restartPreparationDigest,pid);
 const attempt=path.join(s.folder,'cold-start-attempt.json'),initialized=path.join(s.folder,'cold-start-initialized.json'),result=path.join(s.folder,'restart-result.json');
 if([attempt,initialized,result].some(exists)||stageInventory(s.folder).length||intentInventory(s.folder).length)throw Error('Interrupted cold startup requires independent review.');
 const assertCurrent=()=>{if(snapshot(loc).saved.digest!==s.saved.digest)throw Error('Cold-start binding changed.');return true;};
 let releasedDigest;
 let attemptDigest,stage=0,previousStageDigest,currentIntentDigest,verifiedSchemaReceiptDigest;
 const stageBinding=()=>({coldDigest:s.saved.digest,attemptDigest,pid,journal:journalVersion,receiptVersion:transactionReceiptVersion});
 return Object.freeze({record:Object.freeze(c),runtime:loc.runtime,rehydrationOnly:false,assertCurrent,
  verifyHydrationObservation(_observation){throw Error('Readiness-only observation unavailable.');},
  async verifyPriorTransactions(_client){},
  begin(){
   assertCurrent();
   const raw=bytes({schema:1,kind:'writer-loss-cold-start-attempt',coldStartDigest:s.saved.digest,processId:pid,recordedAt:new Date().toISOString(),businessTrafficAllowed:false,stageCount:recoveryStageCount,journalVersion,transactionReceiptVersion});
   retain(attempt,raw);attemptDigest=hash(raw);previousStageDigest=attemptDigest;assertCurrent();
  },
  recordStageIntent(n){
   assertCurrent();
   if(!attemptDigest||read(attempt).digest!==attemptDigest||n!==stage+1||n>recoveryStageCount)throw Error('Invalid recovery stage intent boundary.');
   const progress=inspectColdStageProgress(s.folder,stageBinding());
   if(progress.recordedStages!==stage||progress.lastDigest!==previousStageDigest||progress.pendingStage!==null)throw Error('Recovery stage intent evidence changed.');
   const raw=bytes({schema:1,kind:'writer-loss-cold-start-intent',coldStartDigest:s.saved.digest,attemptDigest,previousDigest:previousStageDigest,processId:pid,stage:n,stageCount:recoveryStageCount,recordedAt:new Date().toISOString(),businessTrafficAllowed:false});
   retain(path.join(s.folder,intentName(n)),raw);
   const observed=inspectColdStageProgress(s.folder,stageBinding());
   if(observed.pendingStage!==n||observed.pendingIntentDigest!==hash(raw))throw Error('Recovery stage intent not retained.');
   currentIntentDigest=observed.pendingIntentDigest;
   assertCurrent();
  },
  async recordSchemaTransaction(client,n){
   assertCurrent();
   if(!attemptDigest||n!==stage+1||n>schemaStageCount||read(attempt).digest!==attemptDigest)throw Error('Invalid schema receipt boundary.');
   const progress=inspectColdStageProgress(s.folder,stageBinding());
   if(progress.pendingStage!==n||progress.pendingIntentDigest!==currentIntentDigest||progress.recordedStages!==stage||progress.lastDigest!==previousStageDigest)throw Error('Schema receipt intent changed.');
   const evidence=collectSchemaReceiptBinding(s.folder,stageBinding(),progress);
   await appendSchemaTransactionReceipt(client,evidence,n);
   assertCurrent();
  },
  recordStage(n){
   assertCurrent();
   if(!attemptDigest||read(attempt).digest!==attemptDigest||n!==stage+1||n>recoveryStageCount)throw Error('Invalid recovery stage boundary.');
   const progress=inspectColdStageProgress(s.folder,stageBinding());
   if(progress.recordedStages!==stage||progress.lastDigest!==previousStageDigest||progress.pendingStage!==n||!hex(currentIntentDigest)||progress.pendingIntentDigest!==currentIntentDigest)throw Error('Recovery stage evidence changed.');
   const raw=bytes({schema:1,kind:'writer-loss-cold-start-stage',coldStartDigest:s.saved.digest,attemptDigest,previousDigest:previousStageDigest,intentDigest:progress.pendingIntentDigest,processId:pid,stage:n,stageCount:recoveryStageCount,recordedAt:new Date().toISOString(),businessTrafficAllowed:false});
   retain(path.join(s.folder,stageName(n)),raw);stage=n;previousStageDigest=hash(raw);currentIntentDigest=undefined;assertCurrent();
  },
  async verifySchemaTransactions(client){
   assertCurrent();
   if(!attemptDigest||stage!==recoveryStageCount||read(attempt).digest!==attemptDigest)throw Error('Completed initialization required for schema receipt verification.');
   const progress=inspectColdStageProgress(s.folder,stageBinding());
   const observed=await observeSchemaTransactionReceipts(client,collectSchemaReceiptBinding(s.folder,stageBinding(),progress));
   if(progress.recordedStages!==recoveryStageCount||progress.pendingStage!==null||observed.committedStages!==schemaStageCount||!hex(observed.receiptDigest))throw Error('Completed schema transaction receipts missing.');
   assertCurrent();
   verifiedSchemaReceiptDigest=observed.receiptDigest;
  },
  recordInitialized(actualPid){
   assertCurrent();
   if(actualPid!==pid||!attemptDigest||!hex(verifiedSchemaReceiptDigest)||read(attempt).digest!==attemptDigest)throw Error('Cold-start attempt mismatch.');
   const progress=inspectColdStageProgress(s.folder,stageBinding());
   if(stage!==recoveryStageCount||progress.pendingStage!==null||progress.recordedStages!==stage||progress.lastDigest!==previousStageDigest)throw Error('Recovery initialization checkpoints incomplete.');
   retain(initialized,bytes({schema:1,kind:'writer-loss-cold-start-initialized',coldStartDigest:s.saved.digest,attemptDigest,processId:pid,version:c.version,releaseDigest:c.releaseDigest,stageCount:recoveryStageCount,journalVersion,transactionReceiptVersion,schemaReceiptDigest:verifiedSchemaReceiptDigest,lastStageDigest:progress.lastDigest,businessTrafficAllowed:false,recordedAt:new Date().toISOString()}));
   assertCurrent();
  },
  readinessProof(){
   assertCurrent();
   if(!attemptDigest)throw Error('Cold-start initialization unavailable.');
   const a=read(attempt),i=read(initialized);
   if(a.digest!==attemptDigest||!matchesColdInitialization(a.record(),i.record(),s.saved.digest,attemptDigest,pid,c.version,c.releaseDigest))throw Error('Cold-start initialization differs.');
   assertCompletedColdStageChain(s.folder,a.record(),i.record(),stageBinding());
   assertCurrent();
   if(read(attempt).digest!==a.digest||read(initialized).digest!==i.digest)throw Error('Cold-start initialization changed.');
   return {recoveryColdStartDigest:s.saved.digest,recoveryStartupAttemptDigest:attemptDigest};
  },
  releasedAcknowledgement(){return releasedDigest;},
  businessReleased(actualPid){
   try{
    if(exists(marker)||actualPid!==pid||!attemptDigest||otherMarkers.some(n=>exists(path.join(loc.runtime,n))))return false;
    const a=read(attempt),i=read(initialized),v=read(result);
    if(a.digest!==attemptDigest||!matchesColdInitialization(a.record(),i.record(),s.saved.digest,attemptDigest,pid,c.version,c.releaseDigest))return false;
    assertCompletedColdStageChain(s.folder,a.record(),i.record(),stageBinding());
    const expected={incidentDigest:c.incidentDigest,authorizationDigest:c.authorizationDigest,coldStartDigest:s.saved.digest,initializedDigest:i.digest,releaseDigest:c.releaseDigest,version:c.version,processId:pid};
    const matched=matchesColdAcknowledgement(v.record(),expected)&&!exists(marker)&&!otherMarkers.some(n=>exists(path.join(loc.runtime,n)))&&read(attempt).digest===a.digest&&read(initialized).digest===i.digest&&read(result).digest===v.digest;
    if(matched)releasedDigest=hash(bytes(v.record()));
    return matched;
   }catch{return false;}
  }
 });
}
export async function verifyRecoveryColdStartDatabase(client,start,healthy){
 const owner=await assertMaintenanceOwner(client),controller=new AbortController();
 const check=async()=>{if(!healthy())throw Error('Cold-start database session lost.');await assertMaintenanceOwner(client,owner);start.assertCurrent();};
 await check();
 await withMaintenanceTableFence(client,{owner,signal:controller.signal,assertActive:check},async fence=>{
  const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
  if(q.rows.length!==1||dbKeys.some(k=>q.rows[0][k]!==start.record.database[k]))throw Error('Cold-start database differs.');
  const tables=await fingerprintPublicTables(client),entries=Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0);
  if(entries.length!==start.record.tableCount||hash(JSON.stringify(entries))!==start.record.tableSetDigest)throw Error('Reviewed database changed before cold startup.');
  await fence.assertActive();await assertRecoveryDatabaseIdle(client);
  if(compareRecoveryCatalog(start.record.recoveryCatalog,await fingerprintRecoveryCatalog(client,{schema:start.record.recoveryCatalog?.schema??1}))!=='matched')throw Error('Pre-initialization catalog or sequence evidence differs.');
  const uploadOptions={signal:fence.signal,assertActive:()=>fence.assertActive()};
  if(compareRecoveryUploads(start.record.recoveryUploads,await fingerprintRecoveryUploads(path.join(start.runtime,'uploads'),uploadOptions))!=='matched')throw Error('Pre-initialization uploads differ.');
  await fence.assertActive();await assertRecoveryDatabaseIdle(client);await start.verifyPriorTransactions(client);await fence.assertActive();await assertRecoveryDatabaseIdle(client);start.begin();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
 });
 await check();
}
export async function completeRecoveryColdStart(loc,authorization,ready,assertMutex,observeNativeReady,observeDatabaseReceipts){
 policy();
 if(typeof observeNativeReady!=='function'||typeof observeDatabaseReceipts!=='function'||await assertMutex()!==true||ready?.verified!==true||!Number.isSafeInteger(ready.pid)||ready.pid<1||ready.pid===authorization.previousPid)throw Error('Native readiness unavailable.');
 const s=snapshot(loc),c=s.c,attempt=read(path.join(s.folder,'cold-start-attempt.json')),initialized=read(path.join(s.folder,'cold-start-initialized.json')),a=attempt.record(),i=initialized.record();
 if(c.incidentDigest!==authorization.incidentDigest||c.authorizationDigest!==authorization.authorizationDigest||c.releaseDigest!==ready.digest||c.version!==ready.version||!matchesColdInitialization(a,i,s.saved.digest,attempt.digest,ready.pid,ready.version,ready.digest))throw Error('Initialized process differs.');
 const chainBinding={coldDigest:s.saved.digest,attemptDigest:attempt.digest,pid:ready.pid,journal:a.journalVersion,receiptVersion:a.transactionReceiptVersion};
 const progress=assertCompletedColdStageChain(s.folder,a,i,chainBinding);
 if(a.transactionReceiptVersion!==transactionReceiptVersion||!hex(i.schemaReceiptDigest))throw Error('Complete initialization transaction receipts required.');
 const receiptBinding=collectSchemaReceiptBinding(s.folder,chainBinding,progress);
 const result={schema:1,kind:'writer-loss-restart-result',incidentDigest:c.incidentDigest,authorizationDigest:c.authorizationDigest,coldStartDigest:s.saved.digest,initializedDigest:initialized.digest,releaseDigest:c.releaseDigest,version:c.version,processId:ready.pid,recordedAt:new Date().toISOString(),readinessObserved:true,liveRestorePerformed:false};
 const target=path.join(s.folder,'restart-result.json');
 let writer;
 const fresh=async()=>{
  if(await assertMutex()!==true)throw Error('Native mutex lost.');
  const observed=await observeNativeReady();
  if(observed?.verified!==true||observed.pid!==ready.pid||observed.version!==ready.version||observed.digest!==ready.digest)throw Error('Native process changed.');
  const proof=await verifyInstalledRelease(c.version,ready.pid);
  if(!matchesColdReadiness(proof,s.saved.digest,attempt.digest))throw Error('Readiness belongs to another startup attempt.');
  if(!validRecoveryWriter(proof.recoveryWriter)||writer&&!sameRecoveryWriter(writer,proof.recoveryWriter))throw Error('Recovery writer changed before acknowledgement.');
  writer=proof.recoveryWriter;
  const receipts=await observeDatabaseReceipts(c.database,receiptBinding,undefined,undefined,writer);
  if(!sameRecoveryWriter(writer,receipts?.recoveryWriter))throw Error('Independent recovery writer proof differs.');
  if(receipts?.state!=='observed'||receipts.committedStages!==schemaStageCount||receipts.totalStages!==schemaStageCount||receipts.receiptDigest!==i.schemaReceiptDigest||receipts.pendingCommitObserved!==false)throw Error('Native database receipt verification differs.');
  assertCompletedColdStageChain(s.folder,a,i,chainBinding);
  const after=await verifyInstalledRelease(c.version,ready.pid);
  if(!matchesColdReadiness(after,s.saved.digest,attempt.digest)||!sameRecoveryWriter(writer,after.recoveryWriter)||await assertMutex()!==true||snapshot(loc).saved.digest!==s.saved.digest||read(path.join(s.folder,'cold-start-attempt.json')).digest!==attempt.digest||read(path.join(s.folder,'cold-start-initialized.json')).digest!==initialized.digest)throw Error('Cold-start context changed.');
 };
 await fresh();
 // After a power failure between writing the result and clearing the
 // marker, accept only an identical binding with freshly observed readiness.
 if(!exists(target))retain(target,bytes(result));
 const saved=read(target),retained=saved.record();
 if(!matchesColdAcknowledgement(retained,result))throw Error('Conflicting restart acknowledgement.');
 await fresh();
 if(!read(target).raw.equals(saved.raw)||!read(s.marker).raw.equals(s.saved.raw)||otherMarkers.some(n=>exists(path.join(loc.runtime,n))))throw Error('Cold-start acknowledgement changed.');
 fs.unlinkSync(s.marker);syncDir(loc.runtime);return retained;
}

// Shared strict binding for the retained attempt and initialized process.
export function matchesColdAttempt(a,coldDigest,pid){
 return hex(coldDigest)&&Number.isSafeInteger(pid)&&pid>0&&a?.schema===1&&a.kind==='writer-loss-cold-start-attempt'&&a.coldStartDigest===coldDigest&&a.processId===pid&&a.businessTrafficAllowed===false&&typeof a.recordedAt==='string'&&Number.isFinite(Date.parse(a.recordedAt))&&(a.stageCount===undefined||a.stageCount===recoveryStageCount)&&(a.journalVersion===undefined||a.journalVersion===journalVersion&&a.stageCount===recoveryStageCount)&&(a.transactionReceiptVersion===undefined||[1,transactionReceiptVersion].includes(a.transactionReceiptVersion)&&a.journalVersion===journalVersion);
}
export function matchesColdInitialization(a,i,coldDigest,attemptDigest,pid,version,releaseDigest){
 return matchesColdAttempt(a,coldDigest,pid)&&hex(attemptDigest)&&hex(releaseDigest)&&typeof version==='string'&&version.length>0&&i?.schema===1&&i.kind==='writer-loss-cold-start-initialized'&&i.coldStartDigest===coldDigest&&i.attemptDigest===attemptDigest&&i.processId===pid&&i.version===version&&i.releaseDigest===releaseDigest&&i.businessTrafficAllowed===false&&Number.isFinite(Date.parse(i.recordedAt));
}
export function matchesColdReadiness(proof,coldDigest,attemptDigest){
 return hex(coldDigest)&&hex(attemptDigest)&&proof?.recoveryColdStartDigest===coldDigest&&proof.recoveryStartupAttemptDigest===attemptDigest;
}
export function matchesColdAcknowledgement(saved,expected){
 return saved?.schema===1&&saved.kind==='writer-loss-restart-result'&&['incidentDigest','authorizationDigest','coldStartDigest','initializedDigest','releaseDigest'].every(k=>hex(saved[k])&&saved[k]===expected[k])&&saved.version===expected.version&&Number.isSafeInteger(saved.processId)&&saved.processId>0&&saved.processId===expected.processId&&saved.readinessObserved===true&&saved.liveRestorePerformed===false&&Number.isFinite(Date.parse(saved.recordedAt));
}
export function inspectColdStart(loc){
 const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,resumeAvailable:false};
 try{
  if(!exists(path.join(loc.runtime,coldName)))return {state:'no-cold-start',...blocked};
  const s=snapshot(loc),aPath=path.join(s.folder,'cold-start-attempt.json'),iPath=path.join(s.folder,'cold-start-initialized.json'),rPath=path.join(s.folder,'restart-result.json');
  const observe=p=>exists(p)?read(p):null;
  const a=observe(aPath),i=observe(iPath),r=observe(rPath);
  if(['interrupted-readiness-attempt.json','interrupted-readiness-initialized.json','interrupted-readiness-observation.json'].some(n=>exists(path.join(s.folder,n)))){
   if(!a||i||r)throw Error('Conflicting readiness-only attempt evidence.');
   const preparation=read(path.join(s.folder,'interrupted-restart-prepared.json'));
   const evidence=readReadinessOnlyEvidence(loc,s,preparation.digest,{requireInitialized:false});
   if(!evidence.initialized)return {state:'interrupted-readiness-attempt-incomplete',...blocked,incidentDigest:s.c.incidentDigest};
   return {state:'interrupted-readiness-observation-required',...blocked,observationAvailable:interruptedReadinessLaunchEnabled&&writerLossClosureEnabled,operationalReleaseAvailable:interruptedOperationalReleaseEnabled&&interruptedReadinessLaunchEnabled&&writerLossClosureEnabled,processId:evidence.pid,incidentDigest:s.c.incidentDigest};
  }
  const unchanged=(p,v)=>v?read(p).digest===v.digest:!exists(p);
  const stableObservation=()=>{
   if(snapshot(loc).saved.digest!==s.saved.digest||!unchanged(aPath,a)||!unchanged(iPath,i)||!unchanged(rPath,r))throw Error('Cold-start records changed.');
  };
  if(!a){
   if(i||r||stageInventory(s.folder).length||intentInventory(s.folder).length)throw Error('Orphaned cold-start records.');
   stableObservation();
   return {state:'cold-start-not-attempted',...blocked};
  }
  const v=a.record();
  if(!matchesColdAttempt(v,s.saved.digest,v?.processId))throw Error('Invalid cold-start attempt.');
  if(!i){
   if(r)throw Error('Orphaned acknowledgement.');
   const binding={coldDigest:s.saved.digest,attemptDigest:a.digest,pid:v.processId,journal:v.journalVersion??1};
   const progress=v.stageCount===recoveryStageCount?inspectColdStageProgress(s.folder,binding):null;
   stableObservation();
   if(progress&&JSON.stringify(inspectColdStageProgress(s.folder,binding))!==JSON.stringify(progress))throw Error('Stage evidence changed.');
   stableObservation();
   if(exists(path.join(s.folder,'interrupted-restart-prepared.json'))&&writerLossClosureEnabled&&interruptedReadinessLaunchEnabled){
    const preparation=read(path.join(s.folder,'interrupted-restart-prepared.json'));
    assertPreparedReadinessLaunch(loc,s.c.authorizationDigest,preparation.digest);
    stableObservation();
    return {state:'interrupted-readiness-launch-prepared',...blocked,launchAvailable:true,preparationDigest:preparation.digest,incidentDigest:s.c.incidentDigest};
   }
   return {state:'cold-start-initialization-interrupted',...blocked,progressKnown:progress!==null,recordedStages:progress?.recordedStages??null,totalStages:progress?.totalStages??null,stageIntentKnown:progress?.journal===journalVersion,pendingStage:progress?.pendingStage??null,incidentDigest:s.c.incidentDigest,initializationCompletionVerified:false};
  }
  const iv=i.record();
  if(!matchesColdInitialization(v,iv,s.saved.digest,a.digest,v.processId,s.c.version,s.c.releaseDigest))throw Error('Invalid initialized record.');
  assertCompletedColdStageChain(s.folder,v,iv,{coldDigest:s.saved.digest,attemptDigest:a.digest,pid:v.processId});
  const expected={incidentDigest:s.c.incidentDigest,authorizationDigest:s.c.authorizationDigest,coldStartDigest:s.saved.digest,initializedDigest:i.digest,releaseDigest:s.c.releaseDigest,version:s.c.version,processId:v.processId};
  if(r&&!matchesColdAcknowledgement(r.record(),expected))throw Error('Invalid retained acknowledgement.');
  stableObservation();
  return {state:r?'cold-start-acknowledgement-retained':'cold-start-awaiting-acknowledgement',...blocked,resumeAvailable:writerLossClosureEnabled,processId:v.processId,incidentDigest:s.c.incidentDigest};
 }catch{return {state:'cold-start-invalid',...blocked};}
}
// Capture an interrupted-attempt comparison baseline without authorizing continuation.
export function captureInterruptedColdComparison(loc){
 const s=snapshot(loc),aPath=path.join(s.folder,'cold-start-attempt.json');
 const a=read(aPath),v=a.record();
 if(!matchesColdAttempt(v,s.saved.digest,v?.processId))throw Error('Interrupted attempt identity unavailable.');
 const binding={coldDigest:s.saved.digest,attemptDigest:a.digest,pid:v.processId,journal:v.journalVersion??1,receiptVersion:v.transactionReceiptVersion};
 const progress=()=>v.stageCount===recoveryStageCount?inspectColdStageProgress(s.folder,binding):null;
 const initial=progress();
 const schemaReceipts=receiptLimit(v.transactionReceiptVersion)?collectSchemaReceiptBinding(s.folder,binding,initial):null;
 const authorization=read(path.join(s.folder,'restart-authorization.json')).record();
 const reviewPath=path.join(loc.runtime,'writer-loss-evidence',s.c.incidentDigest,authorization.protectedReview.name);
 const review=read(reviewPath);
 if(review.digest!==s.c.reviewDigest)throw Error('Retained review changed.');
 const backup=interruptedBackupBinding(s.c,review.record());
 const assertCurrent=()=>{
  if(snapshot(loc).saved.digest!==s.saved.digest||read(aPath).digest!==a.digest||['cold-start-initialized.json','restart-result.json'].some(n=>exists(path.join(s.folder,n)))||JSON.stringify(progress())!==JSON.stringify(initial))throw Error('Interrupted attempt changed.');
  if(initial===null&&(stageInventory(s.folder).length||intentInventory(s.folder).length))throw Error('Unexpected legacy checkpoint evidence.');
  return true;
 };
 assertCurrent();
 return Object.freeze({record:Object.freeze(s.c),coldStartDigest:s.saved.digest,attemptDigest:a.digest,pid:v.processId,backup,progress:initial&&Object.freeze(initial),schemaReceipts,folder:s.folder,assertCurrent});
}
// The archive identity comes exclusively from the digest-bound protected review.
export function interruptedBackupBinding(record,review){
 const archive=review?.backup,inventory=review?.backupInventory;
 if(typeof archive!=='string'||!/^ars-[A-Za-z0-9_-]+-with-uploads\.dump$/.test(archive)||!hex(inventory?.[archive])||review.incidentDigest!==record?.incidentDigest||review.tableSetDigest!==record.tableSetDigest||review.tableCount!==record.tableCount||review.fullPublicTablesMatched!==true||supportBackupInventoryDigest(inventory)!==record.backupInventoryDigest)throw Error('Retained interrupted backup binding differs.');
 const stem=archive.slice(0,-5);
 const names=[archive,archive+'.sha256',stem+'-uploads.zip',stem+'-uploads.zip.sha256',...(archive.includes('-v2-')?[stem+'.manifest.json',stem+'.manifest.json.sha256']:[])];
 if(names.length!==Object.keys(inventory).length||names.some(n=>!hex(inventory[n])))throw Error('Incomplete retained backup inventory.');
 return Object.freeze({state:'archive-integrity-matched',archive,archiveSha256:inventory[archive],uploadsIncluded:true,inventory:Object.freeze({...inventory})});
}
export function compareInterruptedRestore(record,report,backup,live){
 if(report?.restoreTestPassed!==true||report.liveRestoreApproved!==false||report.isolation!=='separate-postgres-instance'||report.liveVolumeMounted!==false||report.publishedPort!==false||report.uploadArchiveChecked!==true||report.backup!==backup?.archive||report.sha256!==backup?.archiveSha256)throw Error('Independent isolated restore report required.');
 const restored=compareInterruptedPublicTables(record,report.tableFingerprints);
 if(!restored.matches)throw Error('Restored tables differ from the retained reviewed baseline.');
 return {restoredBaselineMatched:true,liveRestoredTablesMatched:live.observedDigest===restored.observedDigest&&live.observedTableCount===restored.observedTableCount};
}
export function compareInterruptedPublicTables(record,tables){
 const entries=Object.entries(tables??{}).sort(([a],[b])=>a<b?-1:a>b?1:0);
 if(!hex(record?.tableSetDigest)||!Number.isSafeInteger(record.tableCount)||record.tableCount<1||!entries.length||entries.some(([name,t])=>!name||!Number.isSafeInteger(t?.rows)||t.rows<0||!hex(t.sha256)))throw Error('Invalid public table comparison evidence.');
 const observedDigest=hash(JSON.stringify(entries));
 return {matches:entries.length===record.tableCount&&observedDigest===record.tableSetDigest,observedDigest,observedTableCount:entries.length};
}
export async function resumeColdStartAcknowledgement(loc,native,confirmation,observeDatabaseReceipts){
 policy();
 if(confirmation!=='COMPLETE VERIFIED RESTART ACKNOWLEDGEMENT'||await native.assertMutex()!==true||await native.assertNativeService()!==true)throw Error('Explicit native acknowledgement required.');
 const state=inspectColdStart(loc);
 if(!['cold-start-awaiting-acknowledgement','cold-start-acknowledgement-retained'].includes(state.state))throw Error('No initialized recovery process to acknowledge.');
 const s=snapshot(loc),c=s.c,a=read(path.join(s.folder,'restart-authorization.json')).record();
 const release={project:c.project,version:c.version,digest:c.releaseDigest,serverDigest:c.serverDigest};
 const verified=await native.reviewNativeRelease(c.project,c.version,'previous');
 if(verified?.schema!==1||verified.activationAllowed!==false||!same(verified.project,c.project)||verified.version!==c.version||verified.digest!==c.releaseDigest||verified.serverDigest!==c.serverDigest||!['signed-source-and-local-build','retained-initial-installation'].includes(verified.provenance))throw Error('Retained release changed.');
 const authorization={state:'restart-authorized',incidentDigest:c.incidentDigest,authorizationDigest:c.authorizationDigest,previousPid:a.previousPid,release};
 const observe=()=>native.observeIncidentReady(authorization);
 const ready=await observe();
 if(ready.pid!==state.processId)throw Error('Initialized process no longer running.');
 return completeRecoveryColdStart(loc,authorization,ready,()=>native.assertMutex(),observe,observeDatabaseReceipts);
}


// Attempt-specific namespace, never a public business table. A receipt is
// inserted on the SAME admitted transaction client as the schema operation.
// No missing receipt is treated as proof of rollback or authority to replay.
function receiptNamespace(attemptDigest){
 if(!hex(attemptDigest))throw Error('Invalid schema receipt attempt.');
 return 'ars_recovery_'+attemptDigest.slice(0,48);
}
function collectSchemaReceiptBinding(folder,binding,progress){
 if(!progress||progress.journal!==journalVersion)throw Error('Schema receipt journal unavailable.');
 const limit=receiptLimit(binding.receiptVersion);
 if(!limit)throw Error('Unsupported transaction receipt version.');
 const count=Math.min(limit,progress.recordedStages+(progress.pendingStage===null?0:1));
 const intents=Object.freeze(Array.from({length:count},(_,i)=>read(path.join(folder,intentName(i+1))).digest));
 if(JSON.stringify(inspectColdStageProgress(folder,binding))!==JSON.stringify(progress))throw Error('Schema receipt intents changed.');
 return Object.freeze({attemptDigest:binding.attemptDigest,coldDigest:binding.coldDigest,pid:binding.pid,receiptVersion:binding.receiptVersion,completedStages:Math.min(limit,progress.recordedStages),pendingStage:progress.pendingStage,intents});
}
function validateSchemaReceiptBinding(b){
 const limit=receiptLimit(b?.receiptVersion);
 if(!limit)throw Error('Unsupported transaction receipt version.');
 if(!hex(b?.attemptDigest)||!hex(b.coldDigest)||!Number.isSafeInteger(b.pid)||b.pid<1||!Number.isSafeInteger(b.completedStages)||b.completedStages<0||b.completedStages>limit||!Array.isArray(b.intents)||b.intents.some(x=>!hex(x))||!(b.pendingStage===null||Number.isSafeInteger(b.pendingStage)&&b.pendingStage>=1&&b.pendingStage<=21&&Math.min(b.pendingStage-1,limit)===b.completedStages)||b.intents.length!==Math.min(limit,b.completedStages+(b.pendingStage===null?0:1)))throw Error('Invalid schema receipt binding.');
}
async function readSchemaReceiptRows(client,b,{lock=false}={}){
 validateSchemaReceiptBinding(b);
 const ns=receiptNamespace(b.attemptDigest),table=ns+'.stage_receipts';
 const q=await client.query("SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=$1) AS present",[ns]);
 if(q.rows?.length!==1||typeof q.rows[0].present!=='boolean')throw Error('Schema receipt namespace unavailable.');
 if(!q.rows[0].present)return null;
 const relation=await client.query("SELECT c.relkind,c.relpersistence,c.relhastriggers,c.relhasrules,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname='stage_receipts'",[ns]);
 const r=relation.rows?.[0];
 if(relation.rows?.length!==1||r.relkind!=='r'||r.relpersistence!=='p'||r.relhastriggers!==false||r.relhasrules!==false||r.relrowsecurity!==false||r.relforcerowsecurity!==false)throw Error('Unexpected schema receipt relation.');
 if(lock)await client.query('LOCK TABLE '+table+' IN SHARE MODE NOWAIT');
 const result=await client.query('SELECT stage,attempt_digest,cold_digest,intent_digest,process_id FROM '+table+' ORDER BY stage LIMIT '+(receiptLimit(b.receiptVersion)+1));
 const rows=result.rows;
 if(!Array.isArray(rows)||rows.length>receiptLimit(b.receiptVersion)||rows.some((r,i)=>r.stage!==i+1||r.attempt_digest!==b.attemptDigest||r.cold_digest!==b.coldDigest||r.intent_digest!==b.intents[i]||r.process_id!==b.pid))throw Error('Schema transaction receipt chain differs.');
 return rows;
}
export async function appendSchemaTransactionReceipt(client,b,n){
 validateSchemaReceiptBinding(b);
 if(n!==b.completedStages+1||n!==b.pendingStage||n>receiptLimit(b.receiptVersion))throw Error('Invalid schema transaction receipt stage.');
 const ns=receiptNamespace(b.attemptDigest),table=ns+'.stage_receipts';
 const previous=await readSchemaReceiptRows(client,b);
 if(n===1){
  if(previous!==null)throw Error('Unexpected existing schema receipt namespace.');
  await client.query('CREATE SCHEMA '+ns);
  await client.query('CREATE TABLE '+table+' (stage INTEGER PRIMARY KEY CHECK(stage BETWEEN 1 AND '+receiptLimit(b.receiptVersion)+'),attempt_digest TEXT NOT NULL,cold_digest TEXT NOT NULL,intent_digest TEXT NOT NULL,process_id INTEGER NOT NULL)');
 }else if(previous?.length!==n-1)throw Error('Previous schema transaction receipt missing.');
 const inserted=await client.query('INSERT INTO '+table+'(stage,attempt_digest,cold_digest,intent_digest,process_id) VALUES($1,$2,$3,$4,$5)',[n,b.attemptDigest,b.coldDigest,b.intents[n-1],b.pid]);
 if(inserted.rowCount!==1||(await readSchemaReceiptRows(client,b))?.length!==n)throw Error('Schema transaction receipt not recorded.');
}
export async function observeSchemaTransactionReceipts(client,b){
 if(!b)return {state:'legacy-unavailable',committedStages:null,totalStages:null,receiptDigest:null,pendingCommitObserved:false,automaticReplayAllowed:false};
 const rows=await readSchemaReceiptRows(client,b,{lock:true});
 const count=rows?.length??0;
 if(count<b.completedStages||count>b.intents.length||rows!==null&&count===0)throw Error('Schema transaction receipts conflict with filesystem journal.');
 const pendingCommitObserved=b.pendingStage!==null&&b.pendingStage<=receiptLimit(b.receiptVersion)&&count===b.pendingStage;
 return {state:'observed',committedStages:count,totalStages:receiptLimit(b.receiptVersion),receiptDigest:hash(JSON.stringify([b.receiptVersion,rows])),pendingCommitObserved,automaticReplayAllowed:false};
}


// This path never completes the old attempt, fabricates its final checkpoint,
// or releases business traffic. Launch policy is independently disabled.
function readinessPreparation(loc,s,digest){
 if(!interruptedReadinessLaunchEnabled||!writerLossClosureEnabled||loc.platform!=='win32'||!hex(digest))throw Error('Interrupted readiness launch disabled.');
 const captured=captureInterruptedColdComparison(loc),r=captured.record;
 if(r.recoveryCatalog?.schema!==2)throw Error('Expanded pre-initialization catalog evidence required.');
 const prepared=read(path.join(s.folder,'interrupted-restart-prepared.json')),p=prepared.record();
 if(prepared.digest!==digest||p?.schema!==1||p.kind!=='rs-nextward-interrupted-restart-prepared'||p.originalProcessId!==captured.pid||p.originalAttemptDigest!==captured.attemptDigest||p.coldStartDigest!==captured.coldStartDigest||['incidentDigest','releaseDigest','serverDigest','configurationDigest','databaseBindingDigest'].some(k=>p[k]!==r[k])||['schemaReplayAllowed','startupAllowed','recoveryAllowed','automaticReplayAllowed','businessTrafficAllowed','fullSchemaVerified','processLaunched'].some(k=>p[k]!==false)||!hex(p.schemaReceiptDigest)||!hex(p.restoredCatalogDigest)||!hex(p.hydrationApprovalDigest)||!hex(p.hydrationReceiptDigest)||!hex(p.reviewReceiptDigest)||! /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(p.requestId??'')||!processDefinitelyAbsent(captured.pid))throw Error('Prepared interrupted restart differs.');
 const requestPath=path.join(s.folder,'continuation-request-'+p.requestId+'.json'),reviewPath=path.join(s.folder,'continuation-review-'+p.requestId+'.json'),hydrationPath=path.join(s.folder,'hydration-state-rehearsal-v2-'+p.hydrationApprovalDigest+'.json');
 const req=read(requestPath),rev=read(reviewPath),hydr=read(hydrationPath),request=req.record(),review=rev.record(),hydration=hydr.record(),b=request.binding;
 const progress=captured.progress;
 const plan=classifyInterruptedContinuation(progress,{state:'observed',totalStages:21,committedStages:21,receiptDigest:p.schemaReceiptDigest,pendingCommitObserved:progress?.pendingStage===21,automaticReplayAllowed:false});
 if(plan.state!=='all-transactions-committed-rehydrate-review'||interruptedPlanDigest(plan)!==p.continuationPlanDigest||p.requestDigest!==interruptedContinuationRequestDigest(request)||rev.digest!==p.reviewReceiptDigest||hydr.digest!==p.hydrationReceiptDigest||!b||['incidentDigest','releaseDigest','serverDigest','configurationDigest','databaseBindingDigest','backupInventoryDigest','tableSetDigest'].some(k=>b[k]!==r[k])||b.coldStartDigest!==captured.coldStartDigest||b.attemptDigest!==captured.attemptDigest||b.lastCheckpointDigest!==progress.lastDigest||b.recordedStages!==progress.recordedStages||b.pendingStage!==progress.pendingStage||b.pendingIntentDigest!==progress.pendingIntentDigest||b.schemaReceiptDigest!==p.schemaReceiptDigest||b.restoredCatalogDigest!==p.restoredCatalogDigest||b.continuationPlanDigest!==p.continuationPlanDigest||dbKeys.some(k=>b.database?.[k]!==r.database[k])||b.catalogDigest!==r.recoveryCatalog?.catalogDigest||b.sequenceDigest!==r.recoveryCatalog?.sequenceDigest||b.uploadsDigest!==r.recoveryUploads?.digest)throw Error('Prepared request no longer matches original evidence.');
 const reviewed=verifyConfiguredInterruptedContinuation(request,review.approval,b);
 if(reviewed.state!=='interrupted-review-signature-matched'||!rev.raw.equals(bytes(makeInterruptedReviewReceipt(request,review.approval,b,reviewed))))throw Error('Prepared review unavailable.');
 const signed=verifyConfiguredInterruptedHydration(request,hydration.signedApproval,b,rev.digest);
 if(signed.state!=='hydration-rehearsal-signature-matched'||signed.approvalDigest!==p.hydrationApprovalDigest||hydration.requestId!==p.requestId||hydration.requestDigest!==p.requestDigest||hydration.attemptDigest!==p.originalAttemptDigest||hydration.reviewReceiptDigest!==rev.digest||hydration.state!=='hydration-state-reconstruction-verified'||hydration.stateReconstructed!==true||hydration.queryCount!==18||hydration.observationVersion!==2||!hex(hydration.observationDigest)||['applicationHydrated','startupAllowed','recoveryAllowed','automaticReplayAllowed'].some(k=>hydration[k]!==false))throw Error('Prepared reconstruction unavailable.');
 const approval=verifyConfiguredRestartPreparation(request,p.signedApproval,b,{reviewReceiptDigest:rev.digest,hydrationApprovalDigest:signed.approvalDigest,hydrationReceiptDigest:hydr.digest,allTransactionsCommitted:true,stateReconstructed:true});
 if(approval.state!=='restart-preparation-signature-matched'||approval.approvalDigest!==p.approvalDigest)throw Error('Restart preparation signature unavailable.');
 captured.assertCurrent();
 if(read(requestPath).digest!==req.digest||read(reviewPath).digest!==rev.digest||read(hydrationPath).digest!==hydr.digest||read(path.join(s.folder,'interrupted-restart-prepared.json')).digest!==digest)throw Error('Restart preparation changed.');
 return {captured,p,hydration};
}
export function assertPreparedReadinessLaunch(loc,authorizationDigest,preparationDigest){
 const s=snapshot(loc);
 if(s.c.authorizationDigest!==authorizationDigest||read(path.join(s.c.project,'dist','server.cjs'),256*1024*1024).digest!==s.c.serverDigest||['interrupted-readiness-attempt.json','interrupted-readiness-initialized.json'].some(n=>exists(path.join(s.folder,n))))throw Error('Prepared readiness launch is not eligible.');
 readinessPreparation(loc,s,preparationDigest);
 return true;
}
function captureReadinessOnlyRestart(loc,s,digest,pid){
 assertPreparedReadinessLaunch(loc,s.c.authorizationDigest,digest);
 const {captured,p,hydration}=readinessPreparation(loc,s,digest);
 if(pid===captured.pid)throw Error('New process identity required.');
 const attempt=path.join(s.folder,'interrupted-readiness-attempt.json'),initialized=path.join(s.folder,'interrupted-readiness-initialized.json');
 let attemptDigest,initializedDigest,verified=false,hydrationVerified=false;
 const assertCurrent=()=>{
  const current=readinessPreparation(loc,snapshot(loc),digest);
  if(current.captured.attemptDigest!==captured.attemptDigest||attemptDigest&&read(attempt).digest!==attemptDigest||initializedDigest&&read(initialized).digest!==initializedDigest)throw Error('Readiness-only attempt changed.');
  return true;
 };
 const verifyPriorTransactions=async client=>{
  assertCurrent();
  const q=await observeSchemaTransactionReceipts(client,captured.schemaReceipts);
  if(q.state!=='observed'||q.committedStages!==21||q.totalStages!==21||q.receiptDigest!==p.schemaReceiptDigest)throw Error('Original transaction receipts differ.');
  const portable=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
  if(portable.catalogDigest!==p.restoredCatalogDigest||portable.sequenceDigest!==s.c.recoveryCatalog.sequenceDigest)throw Error('Original independent backup catalog binding differs.');
  assertCurrent();
 };
 const unavailable=()=>{throw Error('Schema replay prohibited in readiness-only mode.');};
 return Object.freeze({record:Object.freeze(s.c),runtime:loc.runtime,rehydrationOnly:true,assertCurrent,verifyPriorTransactions,
  begin(){
   assertCurrent();
   if(attemptDigest||exists(initialized))throw Error('Readiness-only attempt already consumed.');
   const raw=bytes({schema:1,kind:'writer-loss-interrupted-readiness-attempt',preparationDigest:digest,originalAttemptDigest:captured.attemptDigest,coldStartDigest:captured.coldStartDigest,processId:pid,recordedAt:new Date().toISOString(),businessTrafficAllowed:false,schemaReplayAllowed:false});
   retain(attempt,raw);attemptDigest=hash(raw);assertCurrent();
  },
  recordStage:unavailable,recordStageIntent:unavailable,recordSchemaTransaction:unavailable,
  verifyHydrationObservation(observation){
   assertCurrent();
   if(!attemptDigest||!matchesPreparedHydrationObservation(observation,hydration.observationDigest))throw Error('Reconstructed state differs from approved rehearsal.');
   hydrationVerified=true;
  },
  async verifySchemaTransactions(client){if(!attemptDigest)throw Error('Readiness attempt unavailable.');await verifyPriorTransactions(client);verified=true;},
  recordInitialized(actualPid){
   assertCurrent();
   if(actualPid!==pid||!attemptDigest||!verified||!hydrationVerified)throw Error('Readiness-only verification incomplete.');
   const raw=bytes({schema:1,kind:'writer-loss-interrupted-readiness-initialized',preparationDigest:digest,readinessAttemptDigest:attemptDigest,originalAttemptDigest:captured.attemptDigest,schemaReceiptDigest:p.schemaReceiptDigest,hydrationObservationDigest:hydration.observationDigest,processId:pid,releaseDigest:s.c.releaseDigest,version:s.c.version,businessTrafficAllowed:false,schemaReplayAllowed:false,recordedAt:new Date().toISOString()});
   retain(initialized,raw);initializedDigest=hash(raw);assertCurrent();
  },
  readinessProof(){assertCurrent();if(!initializedDigest)throw Error('Readiness-only initialization unavailable.');return {recoveryColdStartDigest:s.saved.digest,recoveryStartupAttemptDigest:attemptDigest,recoveryReadinessOnly:true,recoveryPreparationDigest:digest,recoveryOriginalAttemptDigest:captured.attemptDigest,recoveryReadinessInitializedDigest:initializedDigest,businessTrafficAllowed:false,schemaReplayAllowed:false};},
  releasedAcknowledgement(){return undefined;},
  businessReleased(actualPid){
   if(!interruptedOperationalReleaseEnabled||!verified||!hydrationVerified||actualPid!==pid||!attemptDigest||!initializedDigest)return false;
   return verifyRetainedInterruptedRelease(loc,s,{pid,attemptDigest,initializedDigest,preparationDigest:digest,originalAttemptDigest:captured.attemptDigest});
  }
 });
}


// Native observation binds a separate readiness-only attempt; never accept
// the old PID, a generic /api/ready response, or a normal cold-start receipt.
function readReadinessOnlyEvidence(loc,s,preparationDigest,{requireInitialized=true}={}){
 const prepared=readinessPreparation(loc,s,preparationDigest),{captured,p,hydration}=prepared;
 const ap=path.join(s.folder,'interrupted-readiness-attempt.json'),ip=path.join(s.folder,'interrupted-readiness-initialized.json');
 const attempt=read(ap),a=attempt.record();
 if(a?.schema!==1||a.kind!=='writer-loss-interrupted-readiness-attempt'||a.preparationDigest!==preparationDigest||a.originalAttemptDigest!==captured.attemptDigest||a.coldStartDigest!==captured.coldStartDigest||!Number.isSafeInteger(a.processId)||a.processId<1||a.processId===captured.pid||a.businessTrafficAllowed!==false||a.schemaReplayAllowed!==false||!Number.isFinite(Date.parse(a.recordedAt)))throw Error('Readiness-only attempt binding differs.');
 const initialized=exists(ip)?read(ip):null,i=initialized?.record();
 if(!initialized&&(requireInitialized||exists(path.join(s.folder,'interrupted-readiness-observation.json'))))throw Error('Readiness-only initialization unavailable.');
 if(initialized&&(i?.schema!==1||i.kind!=='writer-loss-interrupted-readiness-initialized'||i.preparationDigest!==preparationDigest||i.readinessAttemptDigest!==attempt.digest||i.originalAttemptDigest!==captured.attemptDigest||i.schemaReceiptDigest!==p.schemaReceiptDigest||i.hydrationObservationDigest!==hydration.observationDigest||i.processId!==a.processId||i.releaseDigest!==s.c.releaseDigest||i.version!==s.c.version||i.businessTrafficAllowed!==false||i.schemaReplayAllowed!==false||!Number.isFinite(Date.parse(i.recordedAt))||Date.parse(i.recordedAt)<Date.parse(a.recordedAt)))throw Error('Readiness-only initialization binding differs.');
 captured.assertCurrent();
 if(read(ap).digest!==attempt.digest||initialized&&read(ip).digest!==initialized.digest||!initialized&&exists(ip))throw Error('Readiness-only evidence changed.');
 return {captured,p,pid:a.processId,attempt,initialized};
}
export function matchesInterruptedReadinessProof(proof,binding){
 return !!binding&&Number.isSafeInteger(binding.pid)&&binding.pid>0&&['coldStartDigest','attemptDigest','preparationDigest','originalAttemptDigest','initializedDigest'].every(k=>hex(binding[k]))&&proof?.processId===binding.pid&&proof.buildVersion===binding.version&&proof.recoveryReadinessOnly===true&&proof.recoveryColdStartDigest===binding.coldStartDigest&&proof.recoveryStartupAttemptDigest===binding.attemptDigest&&proof.recoveryPreparationDigest===binding.preparationDigest&&proof.recoveryOriginalAttemptDigest===binding.originalAttemptDigest&&proof.recoveryReadinessInitializedDigest===binding.initializedDigest&&proof.businessTrafficAllowed===false&&proof.schemaReplayAllowed===false;
}
export async function observeInterruptedReadiness(loc,native,confirmation,observeDatabaseReceipts){
 if(!writerLossClosureEnabled||!interruptedReadinessLaunchEnabled)throw Error('Interrupted readiness observation disabled.');
 if(confirmation!=='OBSERVE INTERRUPTED READINESS ONLY'||typeof observeDatabaseReceipts!=='function'||await native.assertMutex()!==true||await native.assertNativeService()!==true)throw Error('Explicit protected readiness observation required.');
 const s=snapshot(loc),c=s.c,prepared=read(path.join(s.folder,'interrupted-restart-prepared.json'));
 const e=readReadinessOnlyEvidence(loc,s,prepared.digest);
 const binding={pid:e.pid,version:c.version,coldStartDigest:e.captured.coldStartDigest,attemptDigest:e.attempt.digest,preparationDigest:prepared.digest,originalAttemptDigest:e.captured.attemptDigest,initializedDigest:e.initialized.digest};
 const authorization={state:'restart-authorized',incidentDigest:c.incidentDigest,authorizationDigest:c.authorizationDigest,release:{project:c.project,version:c.version,digest:c.releaseDigest,serverDigest:c.serverDigest}};
 const fresh=async()=>{
  if(await native.assertMutex()!==true)throw Error('Native mutex lost.');
  const observed=await native.observeInterruptedReadinessOnly(authorization,prepared.digest);
  if(observed?.verified!==true||observed.pid!==binding.pid||observed.version!==binding.version||observed.digest!==c.releaseDigest||observed.readinessOnly!==true||!hex(observed.instanceDigest)||typeof observed.startedUtc!=='string'||!/^\d{15,20}$/.test(observed.startedUtc))throw Error('Native readiness-only process differs.');
  const proof=await verifyInstalledRelease(binding.version,binding.pid);
  if(!matchesInterruptedReadinessProof(proof,binding)||!validRecoveryWriter(proof.recoveryWriter))throw Error('Readiness-only HTTP proof differs.');
  const receipts=await observeDatabaseReceipts(c.database,e.captured.schemaReceipts,{record:c,restoredCatalogDigest:e.p.restoredCatalogDigest},undefined,proof.recoveryWriter);
  if(!sameRecoveryWriter(proof.recoveryWriter,receipts?.recoveryWriter))throw Error('Independent readiness writer proof differs.');
  if(receipts?.businessBaselineMatched!==true||receipts?.expandedCatalogMatched!==true||receipts?.independentCatalogMatched!==true||receipts?.uploadsMatched!==true)throw Error('Native business or schema baseline verification unavailable.');
  if(receipts?.state!=='observed'||receipts.committedStages!==21||receipts.totalStages!==21||receipts.receiptDigest!==e.p.schemaReceiptDigest||receipts.automaticReplayAllowed!==false)throw Error('Original database receipts changed.');
  const again=readReadinessOnlyEvidence(loc,snapshot(loc),prepared.digest);
  if(again.attempt.digest!==binding.attemptDigest||again.initialized.digest!==binding.initializedDigest||await native.assertMutex()!==true)throw Error('Readiness observation evidence changed.');
  const after=await native.observeInterruptedReadinessOnly(authorization,prepared.digest);
  const afterProof=await verifyInstalledRelease(binding.version,binding.pid);
  if(JSON.stringify(after)!==JSON.stringify(observed)||!matchesInterruptedReadinessProof(afterProof,binding)||!sameRecoveryWriter(proof.recoveryWriter,afterProof.recoveryWriter)||await native.assertMutex()!==true)throw Error('Native process changed during baseline verification.');
  return {instanceDigest:observed.instanceDigest,startedUtc:observed.startedUtc,recoveryWriter:proof.recoveryWriter};
 };
 const first=await fresh(),second=await fresh();
 if(JSON.stringify(first)!==JSON.stringify(second))throw Error('Native process identity changed.');
 const record={schema:1,kind:'writer-loss-interrupted-readiness-observation',incidentDigest:c.incidentDigest,releaseDigest:c.releaseDigest,...binding,...second,schemaReceiptDigest:e.p.schemaReceiptDigest,tableSetDigest:c.tableSetDigest,catalogDigest:c.recoveryCatalog.catalogDigest,restoredCatalogDigest:e.p.restoredCatalogDigest,sequenceDigest:c.recoveryCatalog.sequenceDigest,uploadsDigest:c.recoveryUploads.digest,businessBaselineMatched:true,expandedCatalogMatched:true,independentCatalogMatched:true,uploadsMatched:true,readinessObserved:true,startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,schemaReplayAllowed:false,automaticReplayAllowed:false,fullSchemaVerified:false};
 const target=path.join(s.folder,'interrupted-readiness-observation.json'),raw=bytes(record);
 if(!exists(target))retain(target,raw);
 if(!read(target).raw.equals(raw))throw Error('Conflicting readiness observation.');
 if(JSON.stringify(await fresh())!==JSON.stringify(second)||!read(target).raw.equals(raw))throw Error('Readiness observation changed.');
 return {...record,state:'interrupted-readiness-observed',receiptRetained:true,receiptDigest:hash(raw)};
}

export function matchesPreparedHydrationObservation(observation,expectedDigest){
 return hex(expectedDigest)&&observation?.state==='hydration-state-reconstruction-verified'&&observation.queryCount===18&&observation.observationVersion===2&&observation.stateReconstructed===true&&observation.observationDigest===expectedDigest&&['applicationHydrated','startupAllowed','recoveryAllowed','automaticReplayAllowed'].every(k=>observation[k]===false);
}


// Launch only the exact signed preparation under the native mutex. Failure
// never retries a partially launched process and never removes the cold hold.
export async function launchPreparedInterruptedReadiness(loc,native,confirmation,preparationDigest,verifyDatabase,observeDatabaseReceipts){
 if(!writerLossClosureEnabled||!interruptedReadinessLaunchEnabled)throw Error('Interrupted readiness launch disabled.');
 if(confirmation!=='LAUNCH VERIFIED READINESS ONLY'||!hex(preparationDigest)||typeof verifyDatabase!=='function'||typeof observeDatabaseReceipts!=='function'||await native.assertMutex()!==true||await native.assertNativeService()!==true)throw Error('Explicit protected readiness launch required.');
 const s=snapshot(loc),c=s.c;
 const check=async()=>{
  if(await native.assertMutex()!==true||await native.assertStopped()!==true||await verifyDatabase(c.database)!==true)throw Error('Registered stopped readiness launch unavailable.');
  const release=await native.reviewNativeRelease(c.project,c.version,'previous');
  if(release?.schema!==1||release.activationAllowed!==false||!same(release.project,c.project)||release.version!==c.version||release.digest!==c.releaseDigest||release.serverDigest!==c.serverDigest||!['signed-source-and-local-build','retained-initial-installation'].includes(release.provenance))throw Error('Prepared launch release differs.');
  if(await native.assertMutex()!==true||await native.assertStopped()!==true||snapshot(loc).saved.digest!==s.saved.digest)throw Error('Readiness launch context changed.');
  assertPreparedReadinessLaunch(loc,c.authorizationDigest,preparationDigest);
 };
 await check();
 const authorization={state:'restart-authorized',incidentDigest:c.incidentDigest,authorizationDigest:c.authorizationDigest,release:{project:c.project,version:c.version,digest:c.releaseDigest,serverDigest:c.serverDigest}};
 const ready=await native.launchInterruptedReadinessOnly(authorization,preparationDigest);
 if(ready?.verified!==true||ready.version!==c.version||ready.digest!==c.releaseDigest||!Number.isSafeInteger(ready.pid)||ready.pid<1)throw Error('Readiness launch not verified. Do not retry.');
 const observed=await observeInterruptedReadiness(loc,native,'OBSERVE INTERRUPTED READINESS ONLY',observeDatabaseReceipts);
 if(observed.pid!==ready.pid||observed.preparationDigest!==preparationDigest||observed.businessTrafficAllowed!==false||observed.operationalReady!==false)throw Error('Launched readiness process differs.');
 return observed;
}


function retainIdentical(target,raw){
 if(!exists(target))retain(target,raw);
 if(!read(target).raw.equals(raw))throw Error('Conflicting immutable operational evidence.');
}
function operationalFiles(s){
 return {request:path.join(s.folder,'interrupted-operational-request.json'),observation:path.join(s.folder,'interrupted-readiness-observation.json'),release:path.join(s.folder,'interrupted-operational-release.json'),archive:path.join(s.folder,'interrupted-readiness-cold-marker.json')};
}
function releaseRecord(s,request,observation,observationDigest,approval,approved){
 if(approved?.state!=='operational-review-signature-matched'||!hex(approved.approvalDigest))throw Error('Signed operational release required.');
 return {schema:1,kind:'writer-loss-interrupted-operational-release',incidentDigest:s.c.incidentDigest,coldStartDigest:s.saved.digest,releaseDigest:s.c.releaseDigest,version:s.c.version,pid:observation.pid,attemptDigest:observation.attemptDigest,initializedDigest:observation.initializedDigest,preparationDigest:observation.preparationDigest,originalAttemptDigest:observation.originalAttemptDigest,observationDigest,requestDigest:operationalRequestDigest(request),approvalDigest:approved.approvalDigest,signedApproval:Object.fromEntries(['schema','kind','requestId','requestDigest','observationDigest','decision','issuedAt','expiresAt','signature'].map(k=>[k,approval[k]])),schemaReplayAllowed:false,liveRestorePerformed:false};
}
// Invoked only by the same initialized backend process. A missing marker alone
// is insufficient; a signed, exact, retained authorization must also match.
function verifyRetainedInterruptedRelease(loc,s,expected){
 try{
  if(!interruptedOperationalReleaseEnabled||!interruptedReadinessLaunchEnabled||!writerLossClosureEnabled||exists(s.marker)||otherMarkers.some(n=>exists(path.join(loc.runtime,n))))return false;
  const f=operationalFiles(s),archive=read(f.archive),release=read(f.release),request=read(f.request),observed=read(f.observation),o=observed.record(),r=release.record();
  if(!archive.raw.equals(s.saved.raw)||o.incidentDigest!==s.c.incidentDigest||o.coldStartDigest!==s.saved.digest||o.releaseDigest!==s.c.releaseDigest||o.version!==s.c.version||['pid','attemptDigest','initializedDigest','preparationDigest','originalAttemptDigest'].some(k=>o[k]!==expected[k])||read(path.join(s.folder,'interrupted-readiness-attempt.json')).digest!==expected.attemptDigest||read(path.join(s.folder,'interrupted-readiness-initialized.json')).digest!==expected.initializedDigest||read(path.join(s.folder,'interrupted-restart-prepared.json')).digest!==expected.preparationDigest||read(path.join(loc.control,'instance.json')).digest!==o.instanceDigest||read(path.join(loc.runtime,'.env.local')).digest!==s.c.configurationDigest||read(path.join(loc.control,'database-binding.json')).digest!==s.c.databaseBindingDigest)return false;
  const approved=verifyConfiguredOperationalApproval(request.record(),r.signedApproval,o,observed.digest);
  if(approved.state!=='operational-review-signature-matched'||!release.raw.equals(bytes(releaseRecord(s,request.record(),o,observed.digest,r.signedApproval,approved))))return false;
  return !exists(s.marker)&&!otherMarkers.some(n=>exists(path.join(loc.runtime,n)))&&Object.entries(f).every(([k,file])=>read(file).digest===({request,observation:observed,release,archive})[k].digest);
 }catch{return false;}
}
export async function exportInterruptedOperationalRequest(loc,native,observeDatabaseReceipts){
 if(!interruptedOperationalReleaseEnabled||!interruptedReadinessLaunchEnabled||!writerLossClosureEnabled)throw Error('Operational release disabled.');
 const observed=await observeInterruptedReadiness(loc,native,'OBSERVE INTERRUPTED READINESS ONLY',observeDatabaseReceipts);
 const s=snapshot(loc),f=operationalFiles(s),o=read(f.observation);
 if(o.digest!==observed.receiptDigest||await native.assertMutex()!==true)throw Error('Operational observation changed.');
 if(!exists(f.request))retain(f.request,bytes(makeOperationalApprovalRequest(o.record(),o.digest)));
 const saved=read(f.request);
 if(!operationalRequestMatchesObservation(saved.record(),o.record(),o.digest)||read(f.observation).digest!==o.digest||snapshot(loc).saved.digest!==s.saved.digest||await native.assertMutex()!==true)throw Error('Operational request differs.');
 return {state:'operational-request-retained',incidentDigest:s.c.incidentDigest,requestId:saved.record().requestId,requestDigest:operationalRequestDigest(saved.record()),file:f.request,businessTrafficAllowed:false,startupAllowed:false,recoveryAllowed:false};
}
// The compiled gate remains off. When a verified release enables it, the
// final callback must retain its database table locks through publication.
export async function activateInterruptedOperationalRelease(loc,native,confirmation,approval,assertApproval,observeDatabaseReceipts){
 if(!interruptedOperationalReleaseEnabled||!interruptedReadinessLaunchEnabled||!writerLossClosureEnabled)throw Error('Operational release disabled.');
 if(confirmation!=='ACTIVATE VERIFIED OPERATIONAL RECOVERY'||typeof assertApproval!=='function'||typeof observeDatabaseReceipts!=='function'||await native.assertMutex()!==true)throw Error('Explicit operational recovery authorization required.');
 const observed=await observeInterruptedReadiness(loc,native,'OBSERVE INTERRUPTED READINESS ONLY',observeDatabaseReceipts);
 const s=snapshot(loc),c=s.c,f=operationalFiles(s),o=read(f.observation),request=read(f.request),prepared=read(path.join(s.folder,'interrupted-restart-prepared.json')),e=readReadinessOnlyEvidence(loc,s,prepared.digest),proof=o.record();
 if(o.digest!==observed.receiptDigest)throw Error('Operational readiness observation changed.');
 const authorization={state:'restart-authorized',incidentDigest:c.incidentDigest,authorizationDigest:c.authorizationDigest,release:{project:c.project,version:c.version,digest:c.releaseDigest,serverDigest:c.serverDigest}};
 const current=async()=>{
  if(await native.assertMutex()!==true||await assertApproval()!==true||snapshot(loc).saved.digest!==s.saved.digest||read(f.observation).digest!==o.digest||read(f.request).digest!==request.digest)throw Error('Operational approval context changed.');
  const live=readReadinessOnlyEvidence(loc,snapshot(loc),prepared.digest),n=await native.observeInterruptedReadinessOnly(authorization,prepared.digest);
  if(live.pid!==proof.pid||live.attempt.digest!==proof.attemptDigest||live.initialized.digest!==proof.initializedDigest||n.verified!==true||n.pid!==proof.pid||n.version!==proof.version||n.digest!==proof.releaseDigest||n.instanceDigest!==proof.instanceDigest||n.startedUtc!==proof.startedUtc||n.readinessOnly!==true||!matchesInterruptedReadinessProof(await verifyInstalledRelease(proof.version,proof.pid),proof))throw Error('Operational process changed.');
  const writerProof=await verifyInstalledRelease(proof.version,proof.pid);
  if(!matchesInterruptedReadinessProof(writerProof,proof)||!sameRecoveryWriter(proof.recoveryWriter,writerProof.recoveryWriter))throw Error('Operational writer changed.');
  const approved=verifyConfiguredOperationalApproval(request.record(),approval,proof,o.digest);
  if(approved.state!=='operational-review-signature-matched'||await native.assertMutex()!==true)throw Error('Independent operational signature required.');
  return approved;
 };
 const approved=await current(),record=releaseRecord(s,request.record(),proof,o.digest,approval,approved),raw=bytes(record);
 let published=false;
 await observeDatabaseReceipts(c.database,e.captured.schemaReceipts,{record:c,restoredCatalogDigest:e.p.restoredCatalogDigest},async(receipts,assertProtected)=>{
  if(typeof assertProtected!=='function'||receipts?.state!=='observed'||!sameRecoveryWriter(proof.recoveryWriter,receipts.recoveryWriter)||receipts.receiptDigest!==proof.schemaReceiptDigest||receipts.committedStages!==21||receipts.totalStages!==21||!['businessBaselineMatched','expandedCatalogMatched','independentCatalogMatched','uploadsMatched'].every(k=>receipts[k]===true))throw Error('Final protected baseline unavailable.');
  await assertProtected();await current();
  retainIdentical(f.archive,s.saved.raw);
  retainIdentical(f.release,raw);
  await assertProtected();await current();
  if(await native.assertMutex()!==true||!read(f.release).raw.equals(raw)||!read(f.archive).raw.equals(s.saved.raw)||!read(s.marker).raw.equals(s.saved.raw)||read(f.observation).digest!==o.digest||read(f.request).digest!==request.digest)throw Error('Operational publication evidence changed.');
  // Last irreversible step; original marker survives every earlier failure.
  fs.unlinkSync(s.marker);syncDir(loc.runtime);published=true;
 },proof.recoveryWriter);
 if(!published)throw Error('Operational publication did not occur.');
 const ready=await verifyInstalledRelease(proof.version,proof.pid,3000,{businessOnly:true});
 if(ready.businessTrafficAllowed!==true||ready.operationalReady!==true)throw Error('Operational handoff requires support verification. Do not retry or restart automatically.');
 return {state:'interrupted-operational-release-verified',incidentDigest:c.incidentDigest,processId:proof.pid,receiptDigest:hash(raw),businessTrafficAllowed:true,operationalReady:true,schemaReplayAllowed:false,liveRestorePerformed:false};
}
