// Recovery after loss of both PostgreSQL sessions is not continuity.
// This protected review observes the returned database, never publishes
// a writer, modifies records, replays an operation or removes an incident.
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {inspectProtectedStructuralCounts} from './writer-loss-business-reconciliation.mjs';
import {controlComparisonSql,summarizeControlComparison} from './writer-loss-financial-reconciliation.mjs';
import {stockPayablesSql,summarizeStockPayables} from './writer-loss-stock-payables.mjs';
import {partnerPayrollSql,summarizePartnerPayroll} from './writer-loss-partner-payroll.mjs';
import {partnerControlSql,summarizePartnerControls} from './writer-loss-partner-controls.mjs';
import {importControlSql,summarizeImportControls} from './writer-loss-import-controls.mjs';
import {captureIdleTableEvidence,compareIdleTableEvidence} from './idle-table-content-evidence.mjs';
import {compareIdleProjection} from './desktop-idle-projection-baseline.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false};
const validObservation=o=>o?.state==='hydration-state-reconstruction-verified'&&o.queryCount===18&&o.observationVersion===2&&hex(o.observationDigest)&&o.stateReconstructed===true&&o.applicationHydrated===false&&o.startupAllowed===false&&o.recoveryAllowed===false&&o.automaticReplayAllowed===false;
// Reuse established read-only control queries under the outage table fence.
// Do not invoke the standalone transaction helpers inside this transaction.
// Selected checks, estimates and missing coverage are never accounting clearance.
export async function inspectProtectedOutageFinancialControls(client,verify){
 if(typeof client?.query!=='function'||typeof verify!=='function')throw Error('Protected financial review required.');
 const sections={};
 const checks=[
  ['financial',controlComparisonSql,summarizeControlComparison],
  ['stockPayables',stockPayablesSql,summarizeStockPayables],
  ['partnerPayroll',partnerPayrollSql,rows=>{if(rows.length!==1)throw Error('Unexpected partner payroll result.');return summarizePartnerPayroll(rows[0]);}],
  ['partner',partnerControlSql,summarizePartnerControls],
  ['imports',importControlSql,summarizeImportControls]
 ];
 for(const [name,sql,summarize] of checks){
  await verify();
  const result=await client.query(sql);
  if(!Array.isArray(result?.rows))throw Error('Invalid financial review rows.');
  const report=summarize(result.rows);
  await verify();
  if(report.accountingVerified!==false||report.startupAllowed!==false||report.recoveryAllowed!==false)throw Error('Invalid financial review authority.');
  sections[name]=report;
 }
 return Object.freeze({sections:Object.freeze(sections),externalDocumentsReconciled:false,accountingVerified:false,...blocked});
}
export async function observeFullOutageIdleDatabase({client,binding,evidence,assertLocal,reconstruct,baseline=undefined}){
 if(evidence?.state!=='live-idle-evidence-matched'||!hex(evidence.incidentDigest)||Object.entries(blocked).some(([k,v])=>k!=='automaticReplayAllowed'&&evidence[k]!==v)||binding?.database?.database!=='hardware_pos_ars'||typeof assertLocal!=='function'||typeof reconstruct!=='function')throw Error('Bound idle outage evidence required.');
 const local=()=>{if(assertLocal()!==true)throw Error('Idle outage context changed.');};
 local();
 return withMaintenanceSession(client,'hardware_pos_ars',async session=>{
  local();await verifyDesktopSessionDatabase(client,binding);
  return withMaintenanceTableFence(client,session,fence=>withExclusiveDesktopReview(client,fence,async strict=>{
   const verify=async()=>{local();await strict.assertActive();local();};
   await verify();
   const a=(await reconstruct(client,verify))?.observation;
   if(!validObservation(a))throw Error('Database reconstruction unavailable.');
   await verify();await verifyDesktopSessionDatabase(client,binding);
   const b=(await reconstruct(client,verify))?.observation;
   if(!validObservation(b)||a.observationDigest!==b.observationDigest)throw Error('Returned database reconstruction changed.');
   await verify();
   const structural=await inspectProtectedStructuralCounts(client,verify);
   const financial=await inspectProtectedOutageFinancialControls(client,verify);
   await verify();
   const projection=compareIdleProjection(baseline,a.observationDigest);
   const returnedTables=baseline?.tableEvidence?await captureIdleTableEvidence(client,verify):undefined;
   const publicTableBaselineStatus=compareIdleTableEvidence(baseline?.tableEvidence,returnedTables);
   await verify();
   return Object.freeze({schema:1,kind:'full-outage-idle-observation',incidentDigest:evidence.incidentDigest,checkpointDigest:evidence.checkpointDigest,observationDigest:a.observationDigest,queryCount:18,databaseIdentityMatched:true,exclusiveReviewCompleted:true,reconstructionMatched:true,continuousWitnessVerified:false,preOutageBaselineMatched:false,preOutageProjectionMatched:projection.matched,projectionBaselineStatus:projection.status,projectionBaselineDigest:projection.baselineDigest,structuralReview:structural,financialReview:financial,publicTableBaselineStatus,publicTableBaselineDigest:baseline?.tableEvidence?.digest??null,returnedTableDigest:returnedTables?.digest??null,accountingVerified:false,...blocked});
  }));
 });
}
// Fixed, bounded retry. A new dedicated client is supplied for each attempt.
// Never retry after local evidence changes; never treat timeout as permission.
export async function retryIdleOutageObservation({eligible,observe,intervalMs=3000,windowMs=120000,now=()=>performance.now(),wait=delay}){
 if(typeof eligible!=='function'||typeof observe!=='function'||typeof now!=='function'||typeof wait!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<1000||!Number.isSafeInteger(windowMs)||windowMs<intervalMs||windowMs>120000)throw Error('Invalid outage observation retry.');
 const start=now(),deadline=start+windowMs;
 if(!Number.isFinite(start)||!Number.isFinite(deadline))return null;
 const inWindow=()=>{const current=now();return Number.isFinite(current)&&current>=start&&current<deadline;};
 for(let attempts=0;attempts<Math.ceil(windowMs/intervalMs)+1;attempts++){
  if(!eligible()||!inWindow())return null;
  try{
   const result=await observe();
   if(!eligible()||!inWindow())return null;
   if(result?.kind==='full-outage-idle-observation'&&Object.entries(blocked).every(([k,v])=>result[k]===v))return result;
  }catch{/* Existing incident is retained on all failures. */}
  if(!eligible()||!inWindow())return null;
  await wait(Math.min(intervalMs,Math.max(0,deadline-now())));
 }
 return null;
}

// A full outage can outlast one bounded observation window. Keep the same
// incident under review, with a quiet cooldown between windows, until a
// non-authorizing receipt is obtained or local evidence is no longer eligible.
// This never releases a writer, clears an incident or enables billing.
export async function retryIdleOutageObservationWhileEligible({eligible,observe,intervalMs=3000,windowMs=120000,cooldownMs=30000,now=()=>performance.now(),wait=ms=>delay(ms,undefined,{ref:false})}){
 if(typeof eligible!=='function'||typeof observe!=='function'||typeof now!=='function'||typeof wait!=='function'||!Number.isSafeInteger(cooldownMs)||cooldownMs<1000||cooldownMs>120000)throw Error('Invalid outage observation cooldown.');
 while(eligible()){
  const start=now();
  if(!Number.isFinite(start))return null;
  const result=await retryIdleOutageObservation({eligible,observe,intervalMs,windowMs,now,wait});
  const ended=now();
  if(!eligible()||!Number.isFinite(ended)||ended<start)return null;
  if(result)return result;
  await wait(cooldownMs);
  const resumed=now();
  if(!Number.isFinite(resumed)||resumed<=ended)return null;
 }
 return null;
}
