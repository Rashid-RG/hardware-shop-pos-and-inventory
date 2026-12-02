// GUI review bridge. No live clearance or application startup.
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
import {verifyRecoveryCredentials,recordAuthenticatedReview,revalidateAuthenticatedReview} from './writer-loss-authenticated-review.mjs';
import {observeAuthenticatedHandoff} from './writer-loss-authenticated-handoff.mjs';
import {writerLossClosureEnabled,writerLossClosureBlocker} from './writer-loss-closure-policy.mjs';
import {recordWriterLossRestartResult} from './writer-loss-closure.mjs';
import {offlineRecoveryDiagnostics} from './writer-loss-offline-diagnostics.mjs';
import {settledReview} from './writer-loss-review-workflow.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false,independenceVerified:false,continuousExclusionVerified:false};
const keys=['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'];
const normalize=x=>typeof x==='string'?x.trim().toLowerCase():'';
export function acceptableEvidence(e,r){
 return e?.state==='evidence-matched'&&/^[a-f0-9]{64}$/.test(e.evidenceDigest??'')&&e.allSectionsAvailable===true&&settledReview(r)&&r.checks.restoreReceiptMatched===true&&keys.every(k=>['selected-checks-match','estimate-review'].includes(e.sections?.[k])&&e.sections[k]===r.reconciliation.sections?.[k]);
}
export function validApprovalInput(x){
 const valid=c=>typeof c?.email==='string'&&normalize(c.email).length>0&&c.email.length<=160&&typeof c.password==='string'&&Buffer.byteLength(c.password,'utf8')>=1&&Buffer.byteLength(c.password,'utf8')<=72;
 return !!(valid(x?.operator)&&valid(x?.reviewer)&&normalize(x.operator.email)!==normalize(x.reviewer.email)&&typeof x.reference==='string'&&x.reference===x.reference.trim()&&x.reference.length>0&&x.reference.length<=240&&!/[\x00-\x1f\x7f]/.test(x.reference)&&/^[a-f0-9]{64}$/.test(x.evidenceDigest??''));
}
export async function inspectApproval(root,expected){
 if(typeof root!=='string'||!isAbsolute(root))throw Error('Absolute runtime required.');
 const e=await inspectReconciliationEvidence(root),r=await offlineRecoveryDiagnostics(root,expected);
 if(!acceptableEvidence(e,r))throw Error('Independent review not ready.');
 return {state:'approval-review-ready',evidenceDigest:e.evidenceDigest,sections:e.sections,...blocked};
}
async function exists(path){try{await lstat(path);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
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
  // The protected database session has ended. Keep the native mutex
  // while the exact authorized release starts and readiness is checked.
  if(await native.assertMutex()!==true)throw Error('Native restart ownership unavailable.');
  const ready=await native.restartIncidentAndVerify(observation);
  if(ready.verified!==true||ready.version!==observation.release.version||ready.digest!==observation.release.digest||!Number.isSafeInteger(ready.pid)||ready.pid<1||ready.pid===observation.previousPid||await native.assertMutex()!==true)throw Error('Restart readiness not verified.');
  await recordWriterLossRestartResult(root,observation,ready,()=>native.assertMutex());
  return {state:'incident-restarted',operationalReady:true,version:ready.version,processId:ready.pid,tableCount:observation.tableCount,liveRestorePerformed:false,restartResultRetained:true};
 }
 if(observation.state!=='protected-review-observed'||observation.fullPublicTablesMatched!==true||observation.observationRetained!==true||observation.nativeMutexObserved!==true||observation.releaseVerified!==true||observation.closureBindingPrepared!==true||!Number.isSafeInteger(observation.tableCount)||observation.tableCount<1||observation.reviewDigest!==auth.reviewDigest||observation.evidenceDigest!==input.evidenceDigest||observation.startupAllowed!==false||observation.recoveryAllowed!==false)throw Error('Protected observation unavailable.');
 return {state:'protected-review-observed',distinctAccountsVerified:true,fullPublicTablesMatched:true,tableCount:observation.tableCount,observationRetained:true,nativeMutexObserved:true,releaseVerified:true,closureBindingPrepared:true,locksReleasedOnExit:true,...blocked};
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
  if(action==='INSPECT REVIEW APPROVAL')console.log(JSON.stringify(await inspectApproval(root,expected)));
  else if(['VERIFY ADMIN REVIEW','CLOSE VERIFIED WRITER INCIDENT'].includes(action))console.log(JSON.stringify(await verifyAdminReview(root,expected,await readInput(),action)));
  else throw Error('Invalid action.');
 }catch{console.error('Administrator review unavailable. No live recovery or startup authorized.');process.exitCode=1;}
}
