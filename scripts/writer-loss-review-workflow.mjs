// Graphical workflow for formal review verification. No startup or live restoration.
import {isAbsolute,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyWriterLossArtifacts} from './writer-loss-artifacts.mjs';
import {verifyIncidentBackup} from './writer-loss-backup.mjs';
import {inspectIncidentRestoreReceipt} from './writer-loss-restore-receipt.mjs';
import {runIncidentRestore} from './writer-loss-restore-runner.mjs';
import {inspectRecoveryRequest,recordRecoveryRequest} from './writer-loss-recovery-request.mjs';
import {inspectReconciliationEvidence,recordReconciliationEvidence} from './writer-loss-reconciliation-evidence.mjs';
import {offlineRecoveryDiagnostics} from './writer-loss-offline-diagnostics.mjs';
const blocked={startupAllowed:false,recoveryAllowed:false,accountingVerified:false,continuousExclusionVerified:false};
export function settledReview(report){
 return report?.startupAllowed===false&&report.recoveryAllowed===false&&report.checks?.incidentRetained===true&&report.checks?.databaseIdentityMatched===true&&report.checks?.noDatabaseActivityObserved===true&&report.checks?.evidenceIntegrityMatched===true&&report.reconciliation?.consistentAcrossSections===true;
}
export function nextStage(receipt,request,evidence){
 if(receipt==='restore-receipt-missing')return 'restore';
 if(receipt!=='restore-receipt-matched')return 'blocked';
 if(request==='request-missing')return 'request';
 if(request!=='request-matched')return 'blocked';
 if(evidence==='evidence-missing')return 'snapshot';
 return evidence==='evidence-matched'?'ready':'blocked';
}
export async function verifyIncidentReview(root,expected,confirmation){
 if(confirmation!=='VERIFY INCIDENT REVIEW'||typeof root!=='string'||!isAbsolute(root))throw Error('Explicit review verification required.');
 root=resolve(root);
 const check=async()=>{
  if(!settledReview(await offlineRecoveryDiagnostics(root,expected))||(await verifyWriterLossArtifacts(root)).state!=='artifact-integrity-matched'||(await verifyIncidentBackup(root)).state!=='archive-integrity-matched')throw Error('Verified settled incident and backup required.');
 };
 await check();
 let receipt=await inspectIncidentRestoreReceipt(root);
 if(receipt.state==='restore-receipt-missing'){
  await runIncidentRestore(root,'RUN ISOLATED INCIDENT RESTORE');
  receipt=await inspectIncidentRestoreReceipt(root);
 }
 if(receipt.state!=='restore-receipt-matched')throw Error('Restore receipt unavailable or invalid.');
 await check();
 let request=await inspectRecoveryRequest(root);
 if(request.state==='request-missing')request=await recordRecoveryRequest(root,'REQUEST RECOVERY REVIEW');
 if(request.state!=='request-matched')throw Error('Recovery review request unavailable or stale.');
 let evidence=await inspectReconciliationEvidence(root);
 if(evidence.state==='evidence-missing')evidence=await recordReconciliationEvidence(root,expected,'RETAIN RECONCILIATION EVIDENCE');
 if(evidence.state!=='evidence-matched')throw Error('Reconciliation evidence unavailable or stale.');
 await check();
 const final=await offlineRecoveryDiagnostics(root,expected);
 const retained=await inspectReconciliationEvidence(root);
 if(!settledReview(final)||retained.state!=='evidence-matched'||retained.evidenceDigest!==evidence.evidenceDigest||Object.keys(evidence.sections).some(k=>final.reconciliation.sections[k]!==evidence.sections[k]))throw Error('Review findings changed. Retain evidence for support.');
 return {state:'review-evidence-ready',sections:evidence.sections,allSectionsAvailable:evidence.allSectionsAvailable,independentReviewRequired:true,...blocked};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(process.argv.length!==7)throw Error('Expected review verification arguments.');
  const [root,database,systemIdentifier,databaseOid,confirmation]=process.argv.slice(2);
  console.log(JSON.stringify(await verifyIncidentReview(root,{database,systemIdentifier,databaseOid},confirmation)));
 }catch{console.error('Review verification blocked. Existing evidence is retained; no recovery authorized.');process.exitCode=1;}
}
