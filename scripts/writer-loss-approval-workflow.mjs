import {setupProfile} from './writer-loss-setup-review.mjs';
import {creditProfile,reviewSectionMatches} from './writer-loss-credit-review.mjs';
// GUI review bridge. No live clearance or application startup.
import {verifyRestartReadiness} from './verify-installed-release-readiness.mjs';
import {isAbsolute,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {realpath} from 'node:fs/promises';
import {installedStartupLocations} from './installed-startup-evidence.mjs';
import {createWindowsNativeHost} from './windows-installed-native-host.mjs';
import {createMintNativeHost} from './mint-installed-native-host.mjs';
import {lstat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {inspectReconciliationEvidence} from './writer-loss-reconciliation-evidence.mjs';
import {inspectReviewDecision,recordReviewDecision} from './writer-loss-review-decision.mjs';
import {verifyRecoveryCredentials,recordAuthenticatedReview,revalidateAuthenticatedReview,verifySupportOperator} from './writer-loss-authenticated-review.mjs';
import {observeAuthenticatedHandoff,backupInventory,sameBackupInventory} from './writer-loss-authenticated-handoff.mjs';
import {matchingReleaseReview} from './writer-loss-closure-binding.mjs';
import {readSupportApprovalFile} from './writer-loss-support-review.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker,interruptedReadinessLaunchEnabled} from './writer-loss-closure-policy.mjs';
import {supportRecoveryPublicKey,supportRecoveryKeyFingerprint} from './writer-loss-support-trust.mjs';
import {runWriterRecoveryStartupPreflight} from './writer-loss-startup-coordinator.mjs';
import {prepareWriterOperationalActivation} from './writer-loss-operational-preparation.mjs';
import {completeRecoveryColdStart,resumeColdStartAcknowledgement,captureInterruptedColdComparison,compareInterruptedPublicTables,compareInterruptedRestore,observeSchemaTransactionReceipts,observeInterruptedReadiness,launchPreparedInterruptedReadiness,exportInterruptedOperationalRequest,activateInterruptedOperationalRelease} from './writer-loss-cold-start.mjs';
import pg from 'pg';
import dotenv from 'dotenv';
import {createInstalledDatabaseHost} from './installed-database-host.mjs';
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {assertRecoveryDatabaseIdle} from './recovery-activity-check.mjs';
import {observeRecoveryWriter,validRecoveryWriter} from './recovery-writer-identity.mjs';
import {fingerprintPublicTables,fingerprintRecoveryCatalog,compareRecoveryCatalog,fingerprintRecoveryUploads,compareRecoveryUploads} from './uninstall-table-fingerprints.mjs';
import {processDefinitelyAbsent} from './installed-process-recovery.mjs';
import {verifyBackup} from './verify-backup.mjs';
import {restoreForFullComparison} from './writer-loss-full-compare.mjs';
import {observeWindowsArchivedUploads} from './writer-loss-archive-uploads.mjs';
import {classifyInterruptedContinuation,interruptedPlanDigest} from './interrupted-continuation-plan.mjs';
import {rehearseNormalizedHydration} from './normalized-hydration-queries.mjs';
import {supportRequestDigest,makeSupportRequest,supportBackupInventoryDigest,makeInterruptedContinuationRequest,interruptedContinuationRequestDigest,verifyConfiguredInterruptedContinuation,makeInterruptedReviewReceipt,verifyConfiguredInterruptedHydration,verifyConfiguredRestartPreparation} from './writer-loss-support-approval.mjs';
import {followupComparisonStatus,operatorFindingsBlocked,findingFollowupScope,findingFollowupStatus,retainFindingFollowup} from './writer-loss-artifacts.mjs';
import {inspectWriterLoss,retainedReviewHint} from './writer-loss-inspection.mjs';
import {inspectIncidentRestoreReceipt} from './writer-loss-restore-receipt.mjs';
import {inspectRecoveryRequest} from './writer-loss-recovery-request.mjs';
import {verifyIncidentBackup} from './writer-loss-backup.mjs';
import {open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {offlineRecoveryDiagnostics} from './writer-loss-offline-diagnostics.mjs';
import {settledReview} from './writer-loss-review-workflow.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false,independenceVerified:false,continuousExclusionVerified:false};
const keys=['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'];
const normalize=x=>typeof x==='string'?x.trim().toLowerCase():'';
export function acceptableEvidence(e,r){
 return !operatorFindingsBlocked(r)&&e?.state==='evidence-matched'&&/^[a-f0-9]{64}$/.test(e.evidenceDigest??'')&&e.allSectionsAvailable===true&&settledReview(r)&&r.checks.restoreReceiptMatched===true&&keys.every(k=>reviewSectionMatches(e.sections,r.reconciliation.sections,k));
}
// Diagnostic-only result. Never grants an approval or changes retained evidence.
export function describeApprovalBlockers(e,r){
 const reasons=[];
 if(operatorFindingsBlocked(r))reasons.push('operator-findings-unresolved');
 if(e?.state!=='evidence-matched'||!/^[a-f0-9]{64}$/.test(e.evidenceDigest??''))reasons.push('retained-evidence-unverified');
 if(!settledReview(r)||r?.checks?.restoreReceiptMatched!==true)reasons.push('incident-preflight-unverified');
 if(e?.allSectionsAvailable!==true)reasons.push('reconciliation-unavailable');
 const sections=keys.filter(k=>!reviewSectionMatches(e?.sections,r?.reconciliation?.sections,k));
 if(sections.length)reasons.push('reconciliation-incomplete-or-changed');
 const eligible=acceptableEvidence(e,r);
 if(!eligible&&!reasons.length)reasons.push('review-unavailable');
 return {state:eligible?'approval-preflight-matched':'approval-preflight-blocked',reasons,sections,...blocked};
}
// Explain a classification change only. Never substitute fresh labels into
// the retained evidence or pass this diagnostic to an authorization check.
export function legacyCreditComparison(step,e,r){
 if(step!=='snapshot-changed'||!creditProfile(r?.reconciliation?.sections)||
    operatorFindingsBlocked(r)||e?.allSectionsAvailable!==true||
    e.state!=='evidence-matched'||!Object.hasOwn(e,'sections')||
    !e.sections||Object.keys(e.sections).length!==8)return false;
 const saved={business:'selected-checks-match',financial:'review-required',
  stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',
  partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage',inventory:'review-required'};
 return keys.every(k=>Object.hasOwn(e.sections,k)&&e.sections[k]===saved[k]);
}
export async function diagnoseApproval(root,expected,includeProgress=false){
 if(typeof root!=='string'||!isAbsolute(root))throw Error('Absolute runtime required.');
 const before=includeProgress===true?await inspectWriterLoss(root):undefined;
 const evidence=await inspectReconciliationEvidence(root);
 const report=await offlineRecoveryDiagnostics(root,expected);
 const decision=describeApprovalBlockers(evidence,report);
 if(includeProgress!==true)return decision;
 const receipt=report.checks?.restoreReceiptMatched===true?'restore-receipt-matched':(await inspectIncidentRestoreReceipt(root)).state;
 const request=evidence.state==='evidence-missing'?(await inspectRecoveryRequest(root)).state:undefined;
 const after=await inspectWriterLoss(root);
 if(before?.state!=='reconciliation-required'||after.state!==before.state||
    before.incidentDigest!==report.reviewIncident||after.incidentDigest!==before.incidentDigest)throw Error('Incident changed during review.');
 const step=retainedReviewHint({receipt,request,evidence,report,decision,closureEnabled:writerLossClosureEnabled});
 // Live closure and protected review are separate permissions. Expose
 // only the latter on Windows for a fully verified, matching review profile.
 const observationOnly=process.platform==='win32'&&step==='closure-disabled'&&
  decision.state==='approval-preflight-matched'&&!operatorFindingsBlocked(report);
 const setupOnly=observationOnly&&setupProfile(evidence.sections)&&setupProfile(report.reconciliation.sections);
 const creditOnly=observationOnly&&creditProfile(evidence.sections)&&creditProfile(report.reconciliation.sections);
 const progress=legacyCreditComparison(step,evidence,report)?'legacy-credit-comparison':setupOnly?'setup-observation-only':creditOnly?'credit-observation-only':step==='checks-open'&&operatorFindingsBlocked(report)?'operator-review':step;
 const scope=findingFollowupScope(report,evidence);
 const followup=scope?{...scope,status:await findingFollowupStatus(root,scope)}:undefined;
 if(followup?.status==='recorded'){
  followup.comparison=canCompareFollowup(decision)?await followupComparisonStatus(root,scope):'blocked';
 }
 return {...decision,progress,reviewIncident:before.incidentDigest,...(followup?{followup}:{})};
}
export function validApprovalInput(x){
 const valid=c=>typeof c?.email==='string'&&normalize(c.email).length>0&&c.email.length<=160&&typeof c.password==='string'&&Buffer.byteLength(c.password,'utf8')>=1&&Buffer.byteLength(c.password,'utf8')<=72;
 return !!(valid(x?.operator)&&valid(x?.reviewer)&&normalize(x.operator.email)!==normalize(x.reviewer.email)&&typeof x.reference==='string'&&x.reference===x.reference.trim()&&x.reference.length>0&&x.reference.length<=240&&!/[\x00-\x1f\x7f]/.test(x.reference)&&/^[a-f0-9]{64}$/.test(x.evidenceDigest??''));
}
export function recoveryReviewCapabilities(){
 const supportTrustConfigured=typeof supportRecoveryPublicKey==='string'&&supportRecoveryPublicKey.length>0&&/^[a-f0-9]{64}$/.test(supportRecoveryKeyFingerprint??'');
 return {dualAdminActivationAvailable:writerLossClosureEnabled===true,supportActivationAvailable:writerLossClosureEnabled===true&&supportTrustConfigured,supportTrustConfigured};
}
export async function inspectApproval(root,expected){
 if(typeof root!=='string'||!isAbsolute(root))throw Error('Absolute runtime required.');
 const e=await inspectReconciliationEvidence(root),r=await offlineRecoveryDiagnostics(root,expected);
 if(!acceptableEvidence(e,r))throw Error('Independent review not ready.');
 return {state:'approval-review-ready',evidenceDigest:e.evidenceDigest,sections:e.sections,...recoveryReviewCapabilities(),...blocked};
}
async function exists(path){try{await lstat(path);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
export function canCompareFollowup(decision){
 return decision?.state==='approval-preflight-blocked'&&decision.startupAllowed===false&&decision.recoveryAllowed===false&&
  Array.isArray(decision.reasons)&&decision.reasons.length===1&&decision.reasons[0]==='operator-findings-unresolved'&&
  Array.isArray(decision.sections)&&decision.sections.length===0;
}
async function recordWindowsFollowup(root,expected,input,compare=false){
 if(process.platform!=='win32'||!isAbsolute(root)||!validApprovalInput(input)||input.confirmation!==(compare?'COMPARE SAVED FOLLOWUP':'RECHECKED ORIGINAL RECORDS'))throw Error('Explicit follow-up required.');
 const loc=installedStartupLocations();
 root=resolve(root);
 if(root.toLowerCase()!==loc.runtime.toLowerCase())throw Error('Installed runtime required.');
 const native=createWindowsNativeHost({loc,toolProject:await realpath(fileURLToPath(new URL('../',import.meta.url)))});
 return native.withMutex(async()=>{
  const incident=await inspectWriterLoss(root);
  const check=async()=>{
   if(incident.state!=='reconciliation-required'||incident.incidentDigest!==input.incidentDigest||
      await native.assertMutex()!==true||await native.assertIncidentStopped(incident)!==true)throw Error('Stopped incident required.');
   const details=await diagnoseApproval(root,expected,true),scope=details.followup;
   if(details.state!=='approval-preflight-blocked'||details.progress!=='operator-review'||scope?.status!==(compare?'recorded':'missing')||
      (compare&&(!canCompareFollowup(details)||scope.comparison!=='pending'))||
      scope.incidentDigest!==incident.incidentDigest||scope.evidenceDigest!==input.evidenceDigest||
      JSON.stringify(scope.topics)!==JSON.stringify(input.topics)||await native.assertMutex()!==true)throw Error('Review changed.');
   return scope;
  };
  const initial=await check();
  if(compare){
   const observation=await observeAuthenticatedHandoff(root,expected,input.operator,input.reviewer,'OBSERVE FINDING FOLLOWUP',native,{...initial,reference:input.reference});
   if(observation.state!=='protected-followup-observed'||observation.closureBinding!==null||observation.closureBindingPrepared!==false||
      observation.incidentDigest!==initial.incidentDigest||observation.evidenceDigest!==initial.evidenceDigest||
      observation.startupAllowed!==false||observation.recoveryAllowed!==false||observation.fullPublicTablesMatched!==true||
      observation.sectionStatusesMatched!==true||observation.observationRetained!==true||observation.nativeMutexObserved!==true||
      observation.releaseVerified!==true||!Number.isSafeInteger(observation.tableCount)||observation.tableCount<1||
      await followupComparisonStatus(root,initial)!=='on-file')throw Error('Protected comparison unavailable.');
   return {state:'protected-followup-observed',tableCount:observation.tableCount,observationOnly:true,...blocked};
  }
  const pair=await verifyRecoveryCredentials(root,expected,input.operator,input.reviewer);
  if(pair.credentialsVerified!==true||pair.distinctAccountsVerified!==true)throw Error('Independent verification required.');
  const scope=await check();
  return retainFindingFollowup(root,scope,pair,input.reference);
 });
}
export async function verifyAdminReview(root,expected,input,confirmation){
 const closing=confirmation==='CLOSE VERIFIED WRITER INCIDENT';
 if((!closing&&confirmation!=='VERIFY ADMIN REVIEW')||!validApprovalInput(input)||!isAbsolute(root))throw Error('Explicit valid review required.');
 if(closing&&!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 root=resolve(root);
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if((loc.platform==='win32'?root.toLowerCase()!==loc.runtime.toLowerCase():root!==loc.runtime))throw Error('Installed runtime required.');
 const native=loc.platform==='win32'?createWindowsNativeHost({loc,toolProject}):createMintNativeHost({loc,toolProject,fds:(process.env.ARS_MINT_LOCK_FDS??'').split(',').map(Number)});
 return native.withMutex(async()=>{
 const check=async()=>{const e=await inspectApproval(root,expected);if(e.evidenceDigest!==input.evidenceDigest)throw Error('Evidence changed.');};
 await check();
 const pair=await verifyRecoveryCredentials(root,expected,input.operator,input.reviewer);
 if(pair.state!=='distinct-admin-credentials-verified'||pair.credentialsVerified!==true||pair.distinctAccountsVerified!==true)throw Error('Credentials unavailable.');
 await check();
 const reviewer=normalize(input.reviewer.email);
 let decision=await inspectReviewDecision(root);
 if(decision.state==='review-decision-missing')decision=await recordReviewDecision(root,{evidenceDigest:input.evidenceDigest,reviewer,reference:input.reference,decision:'Review accepted'},'RECORD RECOVERY REVIEW DECISION');
 if(decision.state!=='review-decision-matched'||decision.decision!=='Review accepted'||decision.reviewer!==reviewer||decision.reference!==input.reference)throw Error('Existing review decision requires investigation.');
 await check();
 if(!await exists(join(root,'.ars-authenticated-review.json')))await recordAuthenticatedReview(root,expected,{decisionDigest:decision.decisionDigest,operator:input.operator,reviewer:input.reviewer},'RECORD AUTHENTICATED REVIEW');
 const auth=await revalidateAuthenticatedReview(root,expected,input.operator,input.reviewer);
 if(auth.state!=='credential-bound-review-matched')throw Error('Authenticated review unavailable.');
 const observation=await observeAuthenticatedHandoff(root,expected,input.operator,input.reviewer,closing?'CLOSE VERIFIED WRITER INCIDENT':'OBSERVE PROTECTED RECOVERY',native);
 if(closing){
  if(observation.state!=='restart-authorized'||observation.startupHoldRetained!==false||observation.archiveIntegrityObserved!==true||observation.reviewDigest!==auth.reviewDigest||observation.evidenceDigest!==input.evidenceDigest||observation.startupAllowed!==false||observation.recoveryAllowed!==false)throw Error('Closure not verified.');
  // Cold-start authorization is retained under a fresh table fence. Only
  // the verified backend can initialize; business requests remain blocked
  // until the native readiness result is durably acknowledged.
  const preflight=await runWriterRecoveryStartupPreflight({loc,native,authorization:observation});
  const prepared=await prepareWriterOperationalActivation({loc,native,authorization:observation,preflight});
  if(prepared.state!=='operational-cold-start-authorized'||await native.assertMutex()!==true)throw Error('Cold-start authorization unavailable.');
  const ready=await native.restartIncidentAndVerify(observation);
  const completed=await completeRecoveryColdStart(loc,observation,ready,()=>native.assertMutex(),()=>native.observeIncidentReady(observation),(expected,binding,baseline,publish,writer)=>observeNativeRecoveryReceipts(loc,native,expected,binding,baseline,publish,writer));
  return {...await verifyRestartReadiness(completed,()=>native.assertMutex()),privatePreflightVerified:true,writerReclaimed:true,processExited:true,tableCount:prepared.tableCount};
 }
 if(observation.state!=='protected-review-observed'||observation.fullPublicTablesMatched!==true||observation.observationRetained!==true||observation.nativeMutexObserved!==true||observation.releaseVerified!==true||observation.closureBindingPrepared!==true||!Number.isSafeInteger(observation.tableCount)||observation.tableCount<1||observation.reviewDigest!==auth.reviewDigest||observation.evidenceDigest!==input.evidenceDigest||observation.startupAllowed!==false||observation.recoveryAllowed!==false)throw Error('Protected observation unavailable.');
 return {state:'protected-review-observed',distinctAccountsVerified:true,fullPublicTablesMatched:true,tableCount:observation.tableCount,observationRetained:true,nativeMutexObserved:true,releaseVerified:true,closureBindingPrepared:true,locksReleasedOnExit:true,...blocked};
 });
}

export async function prepareSupportRequest(root,expected,input,confirmation){
 if(confirmation!=='EXPORT SUPPORT RECOVERY REQUEST'||!isAbsolute(root)||typeof input?.operator?.email!=='string'||typeof input?.operator?.password!=='string'||!/^[a-f0-9]{64}$/.test(input.evidenceDigest??''))throw Error('Explicit support request required.');
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 root=resolve(root);
 if((loc.platform==='win32'?root.toLowerCase()!==loc.runtime.toLowerCase():root!==loc.runtime))throw Error('Installed runtime required.');
 const native=loc.platform==='win32'?createWindowsNativeHost({loc,toolProject}):createMintNativeHost({loc,toolProject,fds:(process.env.ARS_MINT_LOCK_FDS??'').split(',').map(Number)});
 return native.withMutex(async()=>{
  const incident=await inspectWriterLoss(root);
  const check=async()=>{
   if(await native.assertMutex()!==true||await native.assertIncidentStopped(incident)!==true)throw Error('Protected session drain required.');
   const e=await inspectApproval(root,expected),b=await verifyIncidentBackup(root);
   if(e.evidenceDigest!==input.evidenceDigest||b.state!=='archive-integrity-matched'||b.incidentDigest!==incident.incidentDigest||!b.uploadsIncluded)throw Error('Recovery evidence changed.');
   return b;
  };
  const backup=await check();
  const auth=await verifySupportOperator(root,expected,input.operator);
  const after=await check();
  if(after.archiveSha256!==backup.archiveSha256||after.archive!==backup.archive)throw Error('Backup changed.');
  const version=JSON.parse(await readSupportApprovalFile(join(toolProject,'package.json'),65536)).version;
  const release=await native.reviewNativeRelease(toolProject,version,'previous');
  if(await native.assertNativeService()!==true||!matchingReleaseReview(release,release,toolProject,version))throw Error('Verified release required.');
  const inventory=await backupInventory(root,backup);
  const request=makeSupportRequest({incidentDigest:incident.incidentDigest,evidenceDigest:input.evidenceDigest,archiveSha256:backup.archiveSha256,backupInventoryDigest:supportBackupInventoryDigest(inventory),releaseDigest:release.digest,database:expected,operator:auth.operator});
  const folder=join(root,'writer-loss-evidence',incident.incidentDigest);
  const actual=await realpath(folder);
  if(!(await lstat(folder)).isDirectory()||(loc.platform==='win32'?actual.toLowerCase()!==folder.toLowerCase():actual!==folder))throw Error('Invalid evidence directory.');
  const file=join(folder,'support-request-'+request.requestId+'.json');
  const fd=await open(file,'wx',0o600);
  try{await fd.writeFile(JSON.stringify(request)+'\n');await fd.sync();}finally{await fd.close();}
  if(loc.platform!=='win32'){const d=await open(folder,'r');try{await d.sync();}finally{await d.close();}}
  const final=await check();
  if(final.archiveSha256!==backup.archiveSha256||supportBackupInventoryDigest(await backupInventory(root,final))!==request.backupInventoryDigest||!matchingReleaseReview(release,await native.reviewNativeRelease(toolProject,version,'previous'),toolProject,version))throw Error('Support request evidence changed.');
  // A request must still represent the same authenticated admin and file at export.
  const confirmed=await verifySupportOperator(root,expected,input.operator);
  if(confirmed.operator.id!==auth.operator.id||confirmed.operator.revisionDigest!==auth.operator.revisionDigest||
     await readSupportApprovalFile(file)!==JSON.stringify(request)+'\n')throw Error('Request changed before export.');
  await check();
  return {state:'support-request-retained',requestFile:file,requestId:request.requestId,requestDigest:supportRequestDigest(request),...blocked};
 });
}
export async function importSupportApproval(root,expected,input,confirmation){
 const closing=confirmation==='CLOSE SIGNED SUPPORT INCIDENT';
 if(closing&&!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 if((!closing&&confirmation!=='IMPORT SUPPORT RECOVERY APPROVAL')||!isAbsolute(root)||typeof input?.operator?.email!=='string'||typeof input?.operator?.password!=='string'||typeof input?.approvalPath!=='string'||!isAbsolute(input.approvalPath)||!/^[a-f0-9]{64}$/.test(input.evidenceDigest??''))throw Error('Explicit support approval import required.');
 root=resolve(root);
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if((loc.platform==='win32'?root.toLowerCase()!==loc.runtime.toLowerCase():root!==loc.runtime))throw Error('Installed runtime required.');
 const native=loc.platform==='win32'?createWindowsNativeHost({loc,toolProject}):createMintNativeHost({loc,toolProject,fds:(process.env.ARS_MINT_LOCK_FDS??'').split(',').map(Number)});
 return native.withMutex(async()=>{
  const current=await inspectApproval(root,expected);
  if(current.evidenceDigest!==input.evidenceDigest)throw Error('Review changed.');
  const approval=JSON.parse(await readSupportApprovalFile(resolve(input.approvalPath),8192));
  const observation=await observeAuthenticatedHandoff(root,expected,input.operator,approval,closing?'CLOSE SIGNED SUPPORT INCIDENT':'OBSERVE SUPPORT RECOVERY',native);
  if(closing){
   if(observation.state!=='restart-authorized'||observation.archiveIntegrityObserved!==true||observation.evidenceDigest!==input.evidenceDigest||observation.recoveryAllowed!==false)throw Error('Signed support closure unavailable.');
   const preflight=await runWriterRecoveryStartupPreflight({loc,native,authorization:observation});
   const prepared=await prepareWriterOperationalActivation({loc,native,authorization:observation,preflight});
   if(prepared.state!=='operational-cold-start-authorized'||await native.assertMutex()!==true)throw Error('Cold-start authorization unavailable.');
   const ready=await native.restartIncidentAndVerify(observation);
   const completed=await completeRecoveryColdStart(loc,observation,ready,()=>native.assertMutex(),()=>native.observeIncidentReady(observation),(expected,binding,baseline,publish,writer)=>observeNativeRecoveryReceipts(loc,native,expected,binding,baseline,publish,writer));
   return {...await verifyRestartReadiness(completed,()=>native.assertMutex()),tableCount:prepared.tableCount};
  }
  if(observation.state!=='protected-support-review-observed'||observation.supportApprovalRetained!==true||observation.fullPublicTablesMatched!==true||observation.nativeMutexObserved!==true||observation.releaseVerified!==true||observation.evidenceDigest!==input.evidenceDigest||observation.startupAllowed!==false||observation.recoveryAllowed!==false)throw Error('Protected support review unavailable.');
  return {state:observation.state,tableCount:observation.tableCount,supportApprovalRetained:true,liveRecoveryEnabled:false,...blocked};
 });
}
export async function resumeRecoveryAcknowledgement(root,confirmation){
 if(!writerLossClosureEnabled)throw Error(writerLossClosureBlocker);
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if((loc.platform==='win32'?resolve(root).toLowerCase()!==loc.runtime.toLowerCase():resolve(root)!==loc.runtime))throw Error('Registered runtime required.');
 const native=loc.platform==='win32'?createWindowsNativeHost({loc,toolProject}):createMintNativeHost({loc,toolProject,fds:(process.env.ARS_MINT_LOCK_FDS??'').split(',').map(Number)});
 return native.withMutex(async()=>{
  const result=await resumeColdStartAcknowledgement(loc,native,confirmation,(expected,binding,baseline,publish,writer)=>observeNativeRecoveryReceipts(loc,native,expected,binding,baseline,publish,writer));
  return verifyRestartReadiness(result,()=>native.assertMutex());
 });
}
// Independent registered database observation while the recovered server is
// readiness-only. No writer lease acquisition or public business-table writes.
async function observeNativeRecoveryReceipts(loc,native,expected,binding,baseline,publish,writer){
 if(!validRecoveryWriter(writer))throw Error('Exact readiness writer identity required.');
 const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
 if(Object.keys(expected).some(k=>database.expected[k]!==expected[k])||await native.assertMutex()!==true||await database.verifyDatabase()!==true)throw Error('Native receipt database identity differs.');
 const client=database.createClient();
 try{
  await client.connect();
  await client.query('BEGIN');
  const check=async()=>{
   if(await native.assertMutex()!==true||await database.assertConfiguration()!==true)throw Error('Native receipt scope changed.');
   const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
   if(q.rows.length!==1||Object.keys(expected).some(k=>q.rows[0][k]!==expected[k]))throw Error('Receipt database identity changed.');
   await observeRecoveryWriter(client,{expected:writer});
  };
  await check();
  // The readiness-only app owns the writer lease and cannot serve billing.
  // Do not acquire its writer lease or terminate it. Lock every public table
  // in SHARE mode to exclude table writes during these read-only scans.
  const tablesSql="SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename COLLATE \"C\"";
  let tableInventory=null;
  if(baseline){
   if(baseline.record?.recoveryCatalog?.schema!==2||! /^[a-f0-9]{64}$/.test(baseline.restoredCatalogDigest??''))throw Error('Expanded signed baseline required.');
   const {rows}=await client.query(tablesSql);
   if(!rows.length||rows.some(r=>typeof r.tablename!=='string'||!r.tablename))throw Error('Public table inventory unavailable.');
   tableInventory=JSON.stringify(rows);
   await client.query('LOCK TABLE '+rows.map(r=>'public."'+r.tablename.replaceAll('"','""')+'"').join(',')+' IN SHARE MODE NOWAIT');
  }
  const compareBaseline=async()=>{
   if(!baseline)return {};
   await check();
   if(JSON.stringify((await client.query(tablesSql)).rows)!==tableInventory)throw Error('Native table inventory changed.');
   const held=await client.query("SELECT count(DISTINCT c.oid)::int AS count FROM pg_locks l JOIN pg_class c ON c.oid=l.relation JOIN pg_namespace n ON n.oid=c.relnamespace WHERE l.pid=pg_backend_pid() AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.locktype='relation' AND l.mode='ShareLock' AND l.granted AND n.nspname='public' AND c.relkind IN ('r','p')");
   if(held.rows?.length!==1||held.rows[0].count!==JSON.parse(tableInventory).length)throw Error('Native public table fence lost.');
   const r=baseline.record;
   const businessBaselineMatched=compareInterruptedPublicTables(r,await fingerprintPublicTables(client)).matches;
   const catalog=await fingerprintRecoveryCatalog(client,{schema:2}),portable=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
   const expandedCatalogMatched=compareRecoveryCatalog(r.recoveryCatalog,catalog)==='matched';
   const independentCatalogMatched=portable.catalogDigest===baseline.restoredCatalogDigest&&portable.sequenceDigest===r.recoveryCatalog.sequenceDigest;
   const uploadsMatched=compareRecoveryUploads(r.recoveryUploads,await fingerprintRecoveryUploads(join(loc.runtime,'uploads'),{assertActive:check}))==='matched';
   await check();
   if(!businessBaselineMatched||!expandedCatalogMatched||!independentCatalogMatched||!uploadsMatched)throw Error('Native reviewed baseline differs.');
   return {businessBaselineMatched,expandedCatalogMatched,independentCatalogMatched,uploadsMatched};
  };
  const first=await observeSchemaTransactionReceipts(client,binding);
  const compared=await compareBaseline();
  await check();
  if(JSON.stringify(await observeSchemaTransactionReceipts(client,binding))!==JSON.stringify(first))throw Error('Native receipt evidence changed.');
  if(JSON.stringify(await compareBaseline())!==JSON.stringify(compared))throw Error('Native baseline observation changed.');
  await check();
  const observation={...first,...compared,recoveryWriter:await observeRecoveryWriter(client,{expected:writer})};
  if(publish!==undefined){
   if(!baseline||typeof publish!=='function')throw Error('Final publication requires a protected baseline.');
   await publish(observation,async()=>{
    await check();
    if(JSON.stringify(await observeSchemaTransactionReceipts(client,binding))!==JSON.stringify(first)||JSON.stringify(await compareBaseline())!==JSON.stringify(compared))throw Error('Final publication baseline changed.');
    await check();
   });
  }
  return observation;
 }finally{try{await client.query('ROLLBACK');}finally{await client.end();}}
}
export async function observeRecoveredReadiness(root,confirmation){
 if(!writerLossClosureEnabled||!interruptedReadinessLaunchEnabled)throw Error('Readiness observation disabled.');
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if(loc.platform!=='win32'||!isAbsolute(root)||resolve(root).toLowerCase()!==loc.runtime.toLowerCase()||confirmation!=='OBSERVE INTERRUPTED READINESS ONLY')throw Error('Registered Windows observation required.');
 const native=createWindowsNativeHost({loc,toolProject});
 return native.withMutex(()=>observeInterruptedReadiness(loc,native,confirmation,(expected,binding,baseline,publish,writer)=>observeNativeRecoveryReceipts(loc,native,expected,binding,baseline,publish,writer)));
}
export async function launchRecoveredReadiness(root,confirmation,preparationDigest){
 if(!writerLossClosureEnabled||!interruptedReadinessLaunchEnabled)throw Error('Readiness launch disabled.');
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if(loc.platform!=='win32'||!isAbsolute(root)||resolve(root).toLowerCase()!==loc.runtime.toLowerCase()||confirmation!=='LAUNCH VERIFIED READINESS ONLY')throw Error('Registered Windows launch required.');
 const native=createWindowsNativeHost({loc,toolProject});
 return native.withMutex(async()=>{
  const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
  const verify=async expected=>Object.keys(expected).every(k=>database.expected[k]===expected[k])&&await database.verifyDatabase()===true;
  return launchPreparedInterruptedReadiness(loc,native,confirmation,preparationDigest,verify,(expected,binding,baseline,publish,writer)=>observeNativeRecoveryReceipts(loc,native,expected,binding,baseline,publish,writer));
 });
}
export async function reviewOperationalRelease(root,confirmation,input={}){
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if(loc.platform!=='win32'||!isAbsolute(root)||resolve(root).toLowerCase()!==loc.runtime.toLowerCase())throw Error('Registered Windows recovery required.');
 const native=createWindowsNativeHost({loc,toolProject});
 const observe=(expected,binding,baseline,publish,writer)=>observeNativeRecoveryReceipts(loc,native,expected,binding,baseline,publish,writer);
 return native.withMutex(async()=>{
  if(confirmation==='EXPORT OPERATIONAL RELEASE REQUEST')return exportInterruptedOperationalRequest(loc,native,observe);
  if(confirmation!=='ACTIVATE VERIFIED OPERATIONAL RECOVERY'||!isAbsolute(input.approvalPath))throw Error('Explicit signed operational release required.');
  const raw=await readSupportApprovalFile(input.approvalPath),approval=JSON.parse(raw);
  return activateInterruptedOperationalRelease(loc,native,confirmation,approval,async()=>await readSupportApprovalFile(input.approvalPath)===raw,observe);
 });
}
// Windows diagnostic only. No startup, marker removal, restore or replay.
export async function compareInterruptedInitialization(root,expected,confirmation,approvalPath){
 const reviewing=confirmation==='VERIFY INTERRUPTED CONTINUATION REVIEW';
 if((!reviewing&&confirmation!=='COMPARE INTERRUPTED INITIALIZATION')||!isAbsolute(root)||reviewing&&(!isAbsolute(approvalPath)||!supportRecoveryPublicKey))throw Error('Explicit comparison or provisioned review required.');
 const approvalRaw=reviewing?await readSupportApprovalFile(approvalPath):null;
 const approval=reviewing?JSON.parse(approvalRaw):null;
 const loc=installedStartupLocations(),toolProject=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 if(loc.platform!=='win32'||resolve(root).toLowerCase()!==loc.runtime.toLowerCase())throw Error('Registered Windows runtime required.');
 const native=createWindowsNativeHost({loc,toolProject});
 return native.withMutex(async()=>{
  const captured=captureInterruptedColdComparison(loc),r=captured.record;
  const keys=['database','databaseOid','systemIdentifier'];
  if(keys.some(k=>r.database[k]!==expected[k]))throw Error('Interrupted database binding differs.');
  const stopped=async()=>{
   captured.assertCurrent();
   if(await native.assertMutex()!==true||await native.assertStopped()!==true||!processDefinitelyAbsent(captured.pid))throw Error('Interrupted POS exit not verified.');
   captured.assertCurrent();
  };
  await stopped();
  const database=await createInstalledDatabaseHost({loc,native,Client:pg.Client,parseEnv:dotenv.parse});
  if(keys.some(k=>database.expected[k]!==expected[k])||await database.verifyDatabase()!==true||await native.assertNativeService()!==true)throw Error('Registered database unavailable.');
  const release=await native.reviewNativeRelease(r.project,r.version,'previous');
  if(!matchingReleaseReview(release,release,r.project,r.version)||release.digest!==r.releaseDigest||release.serverDigest!==r.serverDigest)throw Error('Retained release differs.');
  const backup=captured.backup;
  const verifyRetainedBackup=async()=>{
   await stopped();
   await verifyBackup(join(loc.runtime,'backups',backup.archive));
   if(!sameBackupInventory(backup.inventory,await backupInventory(loc.runtime,backup)))throw Error('Retained backup changed.');
   await stopped();
  };
  await verifyRetainedBackup();
  // Never restore into the operational cluster. Restore before taking the
  // live table locks; the native mutex remains held throughout.
  const restored=await restoreForFullComparison(loc.runtime,backup);
  const archivedUploads=await observeWindowsArchivedUploads(loc.runtime,backup);
  await verifyRetainedBackup();
  const client=database.createClient();
  return withMaintenanceSession(client,database.expected.database,async session=>{
   const check=async()=>{
    await session.assertActive();await stopped();
    if(await database.assertConfiguration()!==true)throw Error('Database configuration changed.');
    const q=await client.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_control_system()");
    if(q.rows.length!==1||keys.some(k=>q.rows[0][k]!==expected[k]))throw Error('Database identity changed.');
    await session.assertActive();
   };
   await check();
   return withMaintenanceTableFence(client,session,async fence=>{
    await fence.assertActive();await assertRecoveryDatabaseIdle(client);
    const schemaReceipts=await observeSchemaTransactionReceipts(client,captured.schemaReceipts);
    const first=compareInterruptedPublicTables(r,await fingerprintPublicTables(client));
    const catalogSchema=r.recoveryCatalog?.schema??1;
    const firstCatalog=await fingerprintRecoveryCatalog(client,{schema:catalogSchema});
    const firstPortable=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
    const uploadOptions={signal:fence.signal,assertActive:()=>fence.assertActive()};
    const firstUploads=await fingerprintRecoveryUploads(join(loc.runtime,'uploads'),uploadOptions);
    await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
    const second=compareInterruptedPublicTables(r,await fingerprintPublicTables(client));
    const secondCatalog=await fingerprintRecoveryCatalog(client,{schema:catalogSchema});
    const secondPortable=await fingerprintRecoveryCatalog(client,{schema:2,portable:true});
    if(compareRecoveryCatalog(firstPortable,secondPortable)!=='matched')throw Error('Portable live catalog changed.');
    if(restored.portableCatalog?.profile!=='restore-portable-v1')throw Error('Independent portable backup catalog unavailable.');
    const independentCatalogState=compareRecoveryCatalog(restored.portableCatalog,secondPortable);
    const secondUploads=await fingerprintRecoveryUploads(join(loc.runtime,'uploads'),uploadOptions);
    if(compareRecoveryUploads(firstUploads,secondUploads)!=='matched')throw Error('Upload observation changed.');
    const uploadsState=compareRecoveryUploads(r.recoveryUploads,secondUploads);
    const backupLiveUploadsMatched=compareRecoveryUploads(archivedUploads,secondUploads)==='matched';
    const backupBaselineUploadsState=compareRecoveryUploads(r.recoveryUploads,archivedUploads);
    if(compareRecoveryCatalog(firstCatalog,secondCatalog)!=='matched')throw Error('Catalog observation changed.');
    const selectedCatalogState=compareRecoveryCatalog(r.recoveryCatalog,secondCatalog);
    if(JSON.stringify(first)!==JSON.stringify(second))throw Error('Public table comparison changed.');
    const independent=compareInterruptedRestore(r,restored,backup,second);
    await verifyRetainedBackup();
    await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
    if(!matchingReleaseReview(release,await native.reviewNativeRelease(r.project,r.version,'previous'),r.project,r.version))throw Error('Release changed.');
    await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
    if(JSON.stringify(await observeSchemaTransactionReceipts(client,captured.schemaReceipts))!==JSON.stringify(schemaReceipts))throw Error('Schema transaction receipt observation changed.');
    const continuationPlan=classifyInterruptedContinuation(captured.progress,schemaReceipts);
    // No continuation request is made for changed, legacy or incomplete evidence.
    let continuationRequest=null,continuationReview=null,hydrationRehearsal=null,restartPreparation=null;
    if(first.matches&&independent.liveRestoredTablesMatched&&selectedCatalogState==='matched'&&independentCatalogState==='matched'&&uploadsState==='matched'&&backupLiveUploadsMatched&&backupBaselineUploadsState==='matched'&&captured.progress?.journal===2&&schemaReceipts.state==='observed'&&schemaReceipts.totalStages===21&&continuationPlan.state!=='unresolved-stage-effects'){
     const binding={incidentDigest:r.incidentDigest,coldStartDigest:captured.coldStartDigest,attemptDigest:captured.attemptDigest,lastCheckpointDigest:captured.progress.lastDigest,recordedStages:captured.progress.recordedStages,journalVersion:captured.progress.journal,pendingStage:captured.progress.pendingStage,pendingIntentDigest:captured.progress.pendingIntentDigest,schemaReceiptDigest:schemaReceipts.receiptDigest,continuationPlanDigest:interruptedPlanDigest(continuationPlan),releaseDigest:r.releaseDigest,serverDigest:r.serverDigest,configurationDigest:r.configurationDigest,databaseBindingDigest:r.databaseBindingDigest,backupInventoryDigest:r.backupInventoryDigest,tableSetDigest:second.observedDigest,catalogDigest:secondCatalog.catalogDigest,restoredCatalogDigest:secondPortable.catalogDigest,sequenceDigest:secondCatalog.sequenceDigest,uploadsDigest:secondUploads.digest,database:r.database,selectedChecksMatched:true};
     await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
     if((await realpath(captured.folder)).toLowerCase()!==captured.folder.toLowerCase()||!(await lstat(captured.folder)).isDirectory())throw Error('Invalid continuation evidence directory.');
     if(reviewing){
      if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(approval?.requestId??''))throw Error('Invalid continuation request ID.');
      const file=join(captured.folder,'continuation-request-'+approval.requestId+'.json');
      const raw=await readSupportApprovalFile(file),request=JSON.parse(raw);
      if(['rs-nextward-interrupted-hydration-approval','rs-nextward-interrupted-restart-preparation'].includes(approval.kind)){
       if(continuationPlan.state!=='all-transactions-committed-rehydrate-review'||schemaReceipts.committedStages!==21)throw Error('All initialization transactions must be committed.');
       const receiptPath=join(captured.folder,'continuation-review-'+request.requestId+'.json');
       const receiptRaw=await readSupportApprovalFile(receiptPath),receipt=JSON.parse(receiptRaw);
       const reviewed=verifyConfiguredInterruptedContinuation(request,receipt.approval,binding);
       if(reviewed.state!=='interrupted-review-signature-matched'||JSON.stringify(makeInterruptedReviewReceipt(request,receipt.approval,binding,reviewed))+'\n'!==receiptRaw)throw Error('Prior verified review receipt required.');
       const receiptDigest=createHash('sha256').update(receiptRaw).digest('hex');
       const preparing=approval.kind==='rs-nextward-interrupted-restart-preparation';
       if(preparing&&catalogSchema!==2)throw Error('Expanded pre-initialization catalog evidence required for restart preparation.');
       let hydrationApproval=approval,priorHydrationRaw=null,priorHydrationPath=null;
       if(preparing){
        if(!/^[a-f0-9]{64}$/.test(approval.hydrationApprovalDigest??''))throw Error('Invalid retained hydration approval binding.');
        priorHydrationPath=join(captured.folder,'hydration-state-rehearsal-v2-'+approval.hydrationApprovalDigest+'.json');
        priorHydrationRaw=await readSupportApprovalFile(priorHydrationPath);
        const prior=JSON.parse(priorHydrationRaw);
        hydrationApproval=prior.signedApproval;
        if(prior.kind!=='rs-nextward-interrupted-hydration-rehearsal'||prior.requestId!==request.requestId||prior.attemptDigest!==captured.attemptDigest||prior.reviewReceiptDigest!==receiptDigest||prior.approvalDigest!==approval.hydrationApprovalDigest||prior.state!=='hydration-state-reconstruction-verified'||prior.stateReconstructed!==true||prior.observationVersion!==2||prior.applicationHydrated!==false||prior.startupAllowed!==false||prior.recoveryAllowed!==false||prior.automaticReplayAllowed!==false)throw Error('Verified reconstruction receipt required.');
       }
       const assertRehearsal=async()=>{
        await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
        if(await readSupportApprovalFile(file)!==raw||await readSupportApprovalFile(receiptPath)!==receiptRaw||await readSupportApprovalFile(approvalPath)!==approvalRaw||verifyConfiguredInterruptedContinuation(request,receipt.approval,binding).state!=='interrupted-review-signature-matched')throw Error('Prior review evidence changed.');
        const signed=verifyConfiguredInterruptedHydration(request,hydrationApproval,binding,receiptDigest);
        if(signed.state!=='hydration-rehearsal-signature-matched')throw Error('Separate hydration rehearsal approval required.');
        if(preparing){
         if(await readSupportApprovalFile(priorHydrationPath)!==priorHydrationRaw||signed.approvalDigest!==approval.hydrationApprovalDigest)throw Error('Retained hydration evidence changed.');
         const evidence={reviewReceiptDigest:receiptDigest,hydrationApprovalDigest:signed.approvalDigest,hydrationReceiptDigest:createHash('sha256').update(priorHydrationRaw).digest('hex'),allTransactionsCommitted:true,stateReconstructed:true};
         if(verifyConfiguredRestartPreparation(request,approval,binding,evidence).state!=='restart-preparation-signature-matched')throw Error('Separate restart preparation signature required.');
        }
        return signed;
       };
       const signed=await assertRehearsal();
       // Use the already-built verified recovery inspector from this exact retained release.
       if(toolProject.toLowerCase()!==r.project.toLowerCase())throw Error('Hydration rehearsal requires the exact reviewed release.');
       const modulePath=join(toolProject,'dist','recovery-advanced-controls.mjs');
       if((await realpath(modulePath)).toLowerCase()!==modulePath.toLowerCase()||!(await lstat(modulePath)).isFile())throw Error('Verified recovery inspector unavailable.');
       const {rehearseReconstructedState}=await import(pathToFileURL(modulePath).href);
       if(typeof rehearseReconstructedState!=='function')throw Error('State reconstruction inspector unavailable.');
       const selectObservation=await rehearseNormalizedHydration(client,assertRehearsal);
       const firstHydration=await rehearseReconstructedState(client,assertRehearsal);
       const secondHydration=await rehearseReconstructedState(client,assertRehearsal);
       if(selectObservation.observationVersion!==2||firstHydration.observationVersion!==2||secondHydration.observationVersion!==2||selectObservation.observationDigest!==firstHydration.observationDigest||secondHydration.stateReconstructed!==true||secondHydration.applicationHydrated!==false)throw Error('Hydration reconstruction differs from query observation.');
       if(!matchingReleaseReview(release,await native.reviewNativeRelease(r.project,r.version,'previous'),r.project,r.version))throw Error('Hydration inspector release changed.');
       if(JSON.stringify(firstHydration)!==JSON.stringify(secondHydration)||JSON.stringify(await observeSchemaTransactionReceipts(client,captured.schemaReceipts))!==JSON.stringify(schemaReceipts))throw Error('Hydration rehearsal evidence changed.');
       await assertRehearsal();
       const record={schema:1,kind:'rs-nextward-interrupted-hydration-rehearsal',requestId:request.requestId,requestDigest:interruptedContinuationRequestDigest(request),attemptDigest:captured.attemptDigest,reviewReceiptDigest:receiptDigest,approvalDigest:signed.approvalDigest,signedApproval:Object.fromEntries(['schema','kind','requestId','requestDigest','reviewReceiptDigest','decision','issuedAt','expiresAt','signature'].map(k=>[k,hydrationApproval[k]])),...secondHydration};
       const target=join(captured.folder,'hydration-state-rehearsal-v2-'+signed.approvalDigest+'.json'),recordRaw=JSON.stringify(record)+'\n';
       if(preparing){
        if(priorHydrationRaw!==recordRaw)throw Error('Fresh reconstruction differs from retained rehearsal.');
        const evidence={reviewReceiptDigest:receiptDigest,hydrationApprovalDigest:signed.approvalDigest,hydrationReceiptDigest:createHash('sha256').update(recordRaw).digest('hex'),allTransactionsCommitted:true,stateReconstructed:true};
        const approved=verifyConfiguredRestartPreparation(request,approval,binding,evidence);
        if(approved.state!=='restart-preparation-signature-matched')throw Error('Restart preparation approval unavailable.');
        // Exactly one immutable preparation per interrupted attempt, rather
        // than permitting another approval to replace an existing handoff.
        const prepared={schema:1,kind:'rs-nextward-interrupted-restart-prepared',requestId:request.requestId,requestDigest:interruptedContinuationRequestDigest(request),incidentDigest:r.incidentDigest,coldStartDigest:captured.coldStartDigest,originalAttemptDigest:captured.attemptDigest,originalProcessId:captured.pid,releaseDigest:r.releaseDigest,serverDigest:r.serverDigest,configurationDigest:r.configurationDigest,databaseBindingDigest:r.databaseBindingDigest,schemaReceiptDigest:schemaReceipts.receiptDigest,continuationPlanDigest:interruptedPlanDigest(continuationPlan),restoredCatalogDigest:secondPortable.catalogDigest,...evidence,approvalDigest:approved.approvalDigest,signedApproval:Object.fromEntries(['schema','kind','requestId','requestDigest','reviewReceiptDigest','hydrationApprovalDigest','hydrationReceiptDigest','decision','issuedAt','expiresAt','signature'].map(k=>[k,approval[k]])),schemaReplayAllowed:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,businessTrafficAllowed:false,fullSchemaVerified:false,processLaunched:false};
        const preparationPath=join(captured.folder,'interrupted-restart-prepared.json'),preparedRaw=JSON.stringify(prepared)+'\n';
        await assertRehearsal();
        try{const fd=await open(preparationPath,'wx',0o600);try{await fd.writeFile(preparedRaw);await fd.sync();}finally{await fd.close();}}catch(error){if(error.code!=='EEXIST')throw error;}
        if(await readSupportApprovalFile(preparationPath)!==preparedRaw)throw Error('Conflicting retained restart preparation.');
        await assertRehearsal();
        restartPreparation={state:'read-only-restart-handoff-prepared',receiptRetained:true,receiptDigest:createHash('sha256').update(preparedRaw).digest('hex'),schemaReplayAllowed:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,businessTrafficAllowed:false,processLaunched:false,fullSchemaVerified:false};
       }else{
       try{const fd=await open(target,'wx',0o600);try{await fd.writeFile(recordRaw);await fd.sync();}finally{await fd.close();}}catch(error){if(error.code!=='EEXIST')throw error;}
       if(await readSupportApprovalFile(target)!==recordRaw)throw Error('Conflicting hydration rehearsal evidence.');
       await assertRehearsal();
       hydrationRehearsal={...record,receiptRetained:true,receiptDigest:createHash('sha256').update(recordRaw).digest('hex')};
       }
      }else{
      const verified=verifyConfiguredInterruptedContinuation(request,approval,binding);
      if(verified.state!=='interrupted-review-signature-matched'||await readSupportApprovalFile(file)!==raw||await readSupportApprovalFile(approvalPath)!==approvalRaw)throw Error('Independent continuation review unavailable.');
      await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
      continuationReview=verifyConfiguredInterruptedContinuation(request,approval,binding);
      if(continuationReview.state!=='interrupted-review-signature-matched')throw Error('Continuation review no longer valid.');
      const receipt=makeInterruptedReviewReceipt(request,approval,binding,continuationReview);
      const receiptPath=join(captured.folder,'continuation-review-'+request.requestId+'.json'),receiptRaw=JSON.stringify(receipt)+'\n';
      // One immutable receipt per request. An interrupted write or conflicting
      // signed response requires review, never replacement or deletion.
      try{
       const fd=await open(receiptPath,'wx',0o600);
       try{await fd.writeFile(receiptRaw);await fd.sync();}finally{await fd.close();}
      }catch(error){if(error.code!=='EEXIST')throw error;}
      if(await readSupportApprovalFile(receiptPath)!==receiptRaw)throw Error('Conflicting retained continuation receipt.');
      await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
      if(await readSupportApprovalFile(file)!==raw||await readSupportApprovalFile(approvalPath)!==approvalRaw||await readSupportApprovalFile(receiptPath)!==receiptRaw||verifyConfiguredInterruptedContinuation(request,approval,binding).state!=='interrupted-review-signature-matched')throw Error('Continuation review evidence changed.');
      continuationReview={...continuationReview,receiptRetained:true,receiptDigest:createHash('sha256').update(receiptRaw).digest('hex')};
      }
     }else{
      const request=makeInterruptedContinuationRequest(binding);
      const file=join(captured.folder,'continuation-request-'+request.requestId+'.json');
      const raw=JSON.stringify(request)+'\n',fd=await open(file,'wx',0o600);
      try{await fd.writeFile(raw);await fd.sync();}finally{await fd.close();}
      if(await readSupportApprovalFile(file)!==raw)throw Error('Continuation request not retained.');
      await check();await fence.assertActive();await assertRecoveryDatabaseIdle(client);
      continuationRequest={requestId:request.requestId,requestDigest:interruptedContinuationRequestDigest(request),file};
     }
    }
    if(reviewing&&!continuationReview&&!hydrationRehearsal&&!restartPreparation)throw Error('Fresh selected evidence does not match.');
    return {continuationRequest,continuationReview,hydrationRehearsal,restartPreparation,schemaReceipts,continuationPlan,state:first.matches?'interrupted-public-table-contents-match':'interrupted-public-table-contents-differ',incidentDigest:r.incidentDigest,reviewedTableCount:r.tableCount,observedTableCount:first.observedTableCount,tableContentsMatched:first.matches,selectedCatalogState,catalogSchema,expandedCatalogMatched:catalogSchema===2&&selectedCatalogState==='matched',independentCatalogState,uploadsState,...independent,backupUploadArchiveChecked:true,backupLiveUploadsMatched,backupBaselineUploadsState,schemaAndSequencesVerified:false,automaticReplayAllowed:false,liveRestorePerformed:false,...blocked};
   });
  });
 });
}
async function readInput(){
 const chunks=[];let size=0;
 for await(const chunk of process.stdin){size+=chunk.length;if(size>16384)throw Error('Input too large.');chunks.push(chunk);}
 const encoded=Buffer.concat(chunks).toString('ascii').trim();
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error('Invalid input.');
 return JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length!==7)throw Error('Expected review arguments.');
  const [root,database,systemIdentifier,databaseOid,action]=process.argv.slice(2),expected={database,systemIdentifier,databaseOid};
  if(action==='COMPLETE VERIFIED RESTART ACKNOWLEDGEMENT')console.log(JSON.stringify(await resumeRecoveryAcknowledgement(root,action)));
  else if(action==='EXPORT OPERATIONAL RELEASE REQUEST')console.log(JSON.stringify(await reviewOperationalRelease(root,action)));
  else if(action==='ACTIVATE VERIFIED OPERATIONAL RECOVERY')console.log(JSON.stringify(await reviewOperationalRelease(root,action,await readInput())));
  else if(action==='LAUNCH VERIFIED READINESS ONLY')console.log(JSON.stringify(await launchRecoveredReadiness(root,action,(await readInput()).preparationDigest)));
  else if(action==='OBSERVE INTERRUPTED READINESS ONLY')console.log(JSON.stringify(await observeRecoveredReadiness(root,action)));
  else if(action==='COMPARE INTERRUPTED INITIALIZATION')console.log(JSON.stringify(await compareInterruptedInitialization(root,expected,action)));
  else if(action==='VERIFY INTERRUPTED CONTINUATION REVIEW')console.log(JSON.stringify(await compareInterruptedInitialization(root,expected,action,(await readInput()).approvalPath)));
  else if(action==='COMPARE SAVED FOLLOWUP')console.log(JSON.stringify(await recordWindowsFollowup(root,expected,await readInput(),true)));
  else if(action==='RECORD FINDING FOLLOWUP')console.log(JSON.stringify(await recordWindowsFollowup(root,expected,await readInput())));
  else if(action==='DIAGNOSE REVIEW APPROVAL')console.log(JSON.stringify(await diagnoseApproval(root,expected,true)));
  else if(action==='INSPECT REVIEW APPROVAL')console.log(JSON.stringify(await inspectApproval(root,expected)));
  else if(['IMPORT SUPPORT RECOVERY APPROVAL','CLOSE SIGNED SUPPORT INCIDENT'].includes(action))console.log(JSON.stringify(await importSupportApproval(root,expected,await readInput(),action)));
  else if(action==='EXPORT SUPPORT RECOVERY REQUEST')console.log(JSON.stringify(await prepareSupportRequest(root,expected,await readInput(),action)));
  else if(['VERIFY ADMIN REVIEW','CLOSE VERIFIED WRITER INCIDENT'].includes(action))console.log(JSON.stringify(await verifyAdminReview(root,expected,await readInput(),action)));
  else throw Error('Invalid action.');
 }catch{console.error('Administrator review unavailable. No live recovery or startup authorized.');process.exitCode=1;}
}
