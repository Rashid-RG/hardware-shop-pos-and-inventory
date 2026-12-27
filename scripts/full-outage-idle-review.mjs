// Recovery after loss of both PostgreSQL sessions is not continuity.
// This protected review observes the returned database, never publishes
// a writer, modifies records, replays an operation or removes an incident.
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {acquireHandoffGate,releaseHandoffGate,acquireMaintenanceTransactionFence,assertMaintenanceOwner,assertGateOwner,HANDOFF_CLASS,HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID} from './database-handoff-gate.mjs';
import {establishWriterContinuity} from './writer-continuity-guard.mjs';
import {withExclusiveDesktopReview,assertDesktopReviewQuiet} from './desktop-exclusive-review.mjs';
import {verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {inspectProtectedStructuralCounts} from './writer-loss-business-reconciliation.mjs';
import {controlComparisonSql,summarizeControlComparison} from './writer-loss-financial-reconciliation.mjs';
import {stockPayablesSql,summarizeStockPayables} from './writer-loss-stock-payables.mjs';
import {partnerPayrollSql,summarizePartnerPayroll} from './writer-loss-partner-payroll.mjs';
import {partnerControlSql,summarizePartnerControls} from './writer-loss-partner-controls.mjs';
import {importControlSql,summarizeImportControls} from './writer-loss-import-controls.mjs';
import {captureIdleTableEvidence,compareIdleTableEvidence,captureIdleCatalogEvidence,compareIdleCatalogEvidence} from './idle-table-content-evidence.mjs';
import {compareIdleProjection} from './desktop-idle-projection-baseline.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
import {allowLiveFullOutageWriterTransfer} from './writer-loss-closure-policy.mjs';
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
// Same protected review is used by observation and the disposable handover rehearsal.
async function inspectOutageUnderFence({client,binding,evidence,local,reconstruct,baseline,strict,onReconstructed}){
 const verify=async()=>{local();await strict.assertActive();local();};
 await verify();
 const a=(await reconstruct(client,verify))?.observation;
 if(!validObservation(a))throw Error('Database reconstruction unavailable.');
 await verify();await verifyDesktopSessionDatabase(client,binding);
 const rebuilt=await reconstruct(client,verify),b=rebuilt?.observation;
 if(!validObservation(b)||a.observationDigest!==b.observationDigest)throw Error('Returned database reconstruction changed.');
 await verify();
 const structural=await inspectProtectedStructuralCounts(client,verify);
 const financial=await inspectProtectedOutageFinancialControls(client,verify);
 await verify();
 const projection=compareIdleProjection(baseline,a.observationDigest);
 // Protected review scans all public tables and rechecks exclusion around
 // every cursor read. Allow for Windows filesystem latency on the live path.
 const budget={budgetMs:30000};
 const returnedTables=baseline?.tableEvidence?await captureIdleTableEvidence(client,verify,budget):undefined;
 const publicTableBaselineStatus=compareIdleTableEvidence(baseline?.tableEvidence,returnedTables);
 const returnedCatalog=baseline?.catalogEvidence?await captureIdleCatalogEvidence(client,verify,budget):undefined;
 const catalogBaselineStatus=compareIdleCatalogEvidence(baseline?.catalogEvidence,returnedCatalog);
 await verify();
 if(onReconstructed){if(!rebuilt?.state)throw Error('Reconstructed application state unavailable.');onReconstructed(rebuilt.state);await verify();}
 return Object.freeze({schema:1,kind:'full-outage-idle-observation',incidentDigest:evidence.incidentDigest,checkpointDigest:evidence.checkpointDigest,observationDigest:a.observationDigest,queryCount:18,databaseIdentityMatched:true,exclusiveReviewCompleted:true,reconstructionMatched:true,continuousWitnessVerified:false,preOutageBaselineMatched:false,preOutageProjectionMatched:projection.matched,projectionBaselineStatus:projection.status,projectionBaselineDigest:projection.baselineDigest,structuralReview:structural,financialReview:financial,publicTableBaselineStatus,publicTableBaselineDigest:baseline?.tableEvidence?.digest??null,returnedTableDigest:returnedTables?.digest??null,catalogBaselineStatus,preOutageCatalog:baseline?.catalogEvidence??null,returnedCatalog:returnedCatalog??null,accountingVerified:false,...blocked});
}
export async function observeFullOutageIdleDatabase({client,binding,evidence,assertLocal,reconstruct,baseline=undefined,assertRegistration=()=>true}){
 if(evidence?.state!=='live-idle-evidence-matched'||!hex(evidence.incidentDigest)||Object.entries(blocked).some(([k,v])=>k!=='automaticReplayAllowed'&&evidence[k]!==v)||binding?.database?.database!=='hardware_pos_ars'||typeof assertLocal!=='function'||typeof reconstruct!=='function')throw Error('Bound idle outage evidence required.');
 const local=()=>{if(assertLocal()!==true)throw Error('Idle outage context changed.');};
 const registration=()=>{local();if(typeof assertRegistration!=='function'||assertRegistration()!==true)throw Error('Idle outage registration changed.');local();};
 registration();
 const result=await withMaintenanceSession(client,'hardware_pos_ars',async session=>{
  local();await verifyDesktopSessionDatabase(client,binding);
  return withMaintenanceTableFence(client,session,fence=>withExclusiveDesktopReview(client,fence,async strict=>{
   registration();
   const observed=await inspectOutageUnderFence({client,binding,evidence,local,reconstruct,baseline,strict});
   registration();await strict.assertActive();
   return observed;
  }));
 });
 registration();return result;
}
// Fixed, bounded retry. A new dedicated client is supplied for each attempt.
// Never retry after local evidence changes; never treat timeout as permission.
export async function retryIdleOutageObservation({eligible,observe,intervalMs=3000,windowMs=120000,now=()=>performance.now(),wait=delay,onFailure=/** @type {(error:unknown)=>void} */(()=>{})}){
 if(typeof eligible!=='function'||typeof observe!=='function'||typeof now!=='function'||typeof wait!=='function'||typeof onFailure!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<1000||!Number.isSafeInteger(windowMs)||windowMs<intervalMs||windowMs>120000)throw Error('Invalid outage observation retry.');
 const start=now(),deadline=start+windowMs;
 if(!Number.isFinite(start)||!Number.isFinite(deadline))return null;
 const inWindow=()=>{const current=now();return Number.isFinite(current)&&current>=start&&current<deadline;};
 for(let attempts=0;attempts<Math.ceil(windowMs/intervalMs)+1;attempts++){
  if(!eligible()||!inWindow())return null;
  try{
   const result=await observe();
   if(!eligible()||!inWindow())return null;
   if(result?.kind==='full-outage-idle-observation'&&Object.entries(blocked).every(([k,v])=>result[k]===v))return result;
  }catch(error){/* Existing incident is retained on all failures. */try{onFailure(error);}catch{/* Diagnostics never affect protection. */}}
  if(!eligible()||!inWindow())return null;
  await wait(Math.min(intervalMs,Math.max(0,deadline-now())));
 }
 return null;
}

// A full outage can outlast one bounded observation window. Keep the same
// incident under review, with a quiet cooldown between windows, until a
// non-authorizing receipt is obtained or local evidence is no longer eligible.
// This never releases a writer, clears an incident or enables billing.
export async function retryIdleOutageObservationWhileEligible({eligible,observe,intervalMs=3000,windowMs=120000,cooldownMs=30000,now=()=>performance.now(),wait=ms=>delay(ms,undefined,{ref:false}),onFailure=/** @type {(error:unknown)=>void} */(()=>{})}){
 if(typeof eligible!=='function'||typeof observe!=='function'||typeof now!=='function'||typeof wait!=='function'||!Number.isSafeInteger(cooldownMs)||cooldownMs<1000||cooldownMs>120000)throw Error('Invalid outage observation cooldown.');
 while(eligible()){
  const start=now();
  if(!Number.isFinite(start))return null;
  const result=await retryIdleOutageObservation({eligible,observe,intervalMs,windowMs,now,wait,onFailure});
  const ended=now();
  if(!eligible()||!Number.isFinite(ended)||ended<start)return null;
  if(result)return result;
  await wait(cooldownMs);
  const resumed=now();
  if(!Number.isFinite(resumed)||resumed<=ended)return null;
 }
 return null;
}

// Keep one exclusive-review and replacement-session implementation. Only
// the separately authorized live entry may transfer ownership to a caller.
function assertDisposableOutageClients(client,guardian){
 const disposable=c=>c?.connectionParameters?.database==='hardware_pos_ars'&&c.connectionParameters.host==='127.0.0.1'&&c.connectionParameters.port===55433&&c.connectionParameters.user==='postgres'&&typeof c.release!=='function';
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.platform!=='linux'||process.env.DATABASE_URL!=='postgresql://postgres:ci-continuity-only@127.0.0.1:55433/hardware_pos_ars'||!disposable(client)||!disposable(guardian)||client===guardian)throw Error('Disposable hosted outage handover required.');
}
export async function rehearseFullOutageWriterHandover(options){
 assertDisposableOutageClients(options?.client,options?.guardian);
 return handoverFullOutageWriter(options);
}
// The live entry is limited to the registered Windows scope. It never clears a hold itself.
// A synchronous accept callback must install ownership or refuse the transfer.
export async function transferLiveFullOutageWriter(options,accept){
 if(!allowLiveFullOutageWriterTransfer(options?.binding?.runtime))throw Error('Live full outage writer transfer is not authorized for this runtime.');
 if(typeof accept!=='function'||typeof options?.exerciseReplacement!=='function'||typeof options?.assertAdopted!=='function')throw Error('Protected replacement adoption required.');
 return handoverFullOutageWriter(options,accept);
}
async function handoverFullOutageWriter({client,guardian,binding,evidence,assertLocal,reconstruct,baseline,exerciseReplacement,assertAdopted},accept){
 if(!client||!guardian||client===guardian||typeof client.release==='function'||typeof guardian.release==='function'||typeof client.connect!=='function'||typeof guardian.connect!=='function')throw Error('Independent dedicated replacement sessions required.');
 if(evidence?.state!=='live-idle-evidence-matched'||!hex(evidence.incidentDigest)||Object.entries(blocked).some(([k,v])=>k!=='automaticReplayAllowed'&&evidence[k]!==v)||binding?.database?.database!=='hardware_pos_ars'||typeof assertLocal!=='function'||typeof reconstruct!=='function')throw Error('Bound outage handover evidence required.');
 if(exerciseReplacement!==undefined&&typeof exerciseReplacement!=='function')throw Error('Invalid disposable replacement exercise.');
 const controller=new AbortController();
 let witness,owner,guardianStarted=false,rebuiltState,transferred=false;
 const lose=()=>controller.abort();
 client.on('error',lose);client.on('end',lose);
 const local=()=>{if(controller.signal.aborted||assertLocal()!==true)throw Error('Outage handover protection lost.');};
 // Keep the session checks inside the nested table and activity checks.
 // inspectOutageUnderFence rechecks the local incident before and after
 // each protected read. Re-reading the same files inside each subordinate
 // lock query can exhaust the Windows scan budget on a healthy database.
 const assertSession=async()=>{
  controller.signal.throwIfAborted();
  await assertMaintenanceOwner(client,owner);
  controller.signal.throwIfAborted();
 };
 const assertActive=async()=>{local();await assertSession();local();};
 const lock=async(id,shared=false)=>{
  const q=await client.query('SELECT '+(shared?'pg_try_advisory_lock_shared':'pg_try_advisory_lock')+'($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id]);
  if(q.rows?.length!==1||q.rows[0]?.acquired!==true)throw Error('Replacement ownership unavailable.');
 };
 const unlock=async(id,shared=false)=>{
  const q=await client.query('SELECT '+(shared?'pg_advisory_unlock_shared':'pg_advisory_unlock')+'($1::integer,$2::integer) AS released',[HANDOFF_CLASS,id]);
  if(q.rows?.length!==1||q.rows[0]?.released!==true)throw Error('Replacement lock release not verified.');
 };
 try{
  local();await client.connect();await verifyDesktopSessionDatabase(client,binding);
  await acquireHandoffGate(client);await lock(WRITER_ID);await acquireMaintenanceTransactionFence(client);
  owner=await assertMaintenanceOwner(client);await assertActive();
  const receipt=await withMaintenanceTableFence(client,{owner,signal:controller.signal,assertActive:assertSession},fence=>withExclusiveDesktopReview(client,fence,strict=>inspectOutageUnderFence({client,binding,evidence,local,reconstruct,baseline,strict,onReconstructed:state=>{rebuiltState=state;}})));
  await assertActive();await assertDesktopReviewQuiet(client);
  if(receipt.preOutageProjectionMatched!==true||receipt.publicTableBaselineStatus!=='matched'||receipt.catalogBaselineStatus!=='matched'||receipt.structuralReview?.state!=='structural-checks-matched')throw Error('Matching baseline and structural evidence required for rehearsal.');
  // Downgrade only this session's gate while retaining writer and fence.
  // A shared lock is acquired BEFORE releasing its exclusive counterpart.
  await lock(HANDOFF_ID,true);
  await assertActive();
  await releaseHandoffGate(client);
  local();await assertGateOwner(client,owner,{lockId:WRITER_ID});await assertGateOwner(client,owner,{lockId:TRANSACTION_FENCE_ID});
  guardianStarted=true;
  witness=await establishWriterContinuity({writer:client,guardian,expected:binding.database,assertLocal:async()=>{if(transferred)return await assertAdopted()===true;local();return true;}});
  // The replacement guardian is the only permitted additional session.
  // Fresh statistics, exact backend identity, and no prepared transactions
  // are required at every downgrade boundary. No claim of original continuity.
  const verifyNewOwnership=async(fenced)=>{
   local();await witness.assertContinuous();await verifyDesktopSessionDatabase(client,binding);
   await assertGateOwner(client,owner,{lockId:WRITER_ID});
   if(fenced)await assertGateOwner(client,owner,{lockId:TRANSACTION_FENCE_ID});
   await client.query('SELECT pg_catalog.pg_stat_clear_snapshot()');
   const q=await client.query("SELECT (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE') FROM pg_roles WHERE rolname=current_user) AS visible, NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid() AND NOT (pid=$1::integer AND backend_start=$2::timestamptz AND state='idle')) AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) AS quiet",[witness.owner.pid,witness.owner.started]);
   if(q.rows?.length!==1||q.rows[0]?.visible!==true||q.rows[0]?.quiet!==true)throw Error('Unexpected database activity during replacement handover.');
   await witness.assertContinuous();await assertGateOwner(client,owner,{lockId:WRITER_ID});
   if(fenced)await assertGateOwner(client,owner,{lockId:TRANSACTION_FENCE_ID});
   local();
  };
  await verifyNewOwnership(true);
  await unlock(HANDOFF_ID,true);
  await verifyNewOwnership(true);
  await unlock(TRANSACTION_FENCE_ID);
  await verifyNewOwnership(false);
  // The replacement is exercised under the new witness before adoption.
  // Only synchronous acceptance can retain it after this scope ends.
  const handoff=Object.freeze({...receipt,kind:'full-outage-writer-handoff-observation',newGuardianEstablished:true,writerRetained:true,transactionFenceReleased:true,backendPid:owner.pid,backendStarted:owner.started,guardianPid:witness.owner.pid,guardianStarted:witness.owner.started});
  if(exerciseReplacement){
   if(await exerciseReplacement(Object.freeze({client,witness,state:rebuiltState,observation:receipt,handoff,signal:controller.signal,verify:()=>verifyNewOwnership(false)}))!==true)throw Error('Disposable replacement exercise not accepted.');
   await verifyNewOwnership(false);
  }
  if(accept){
   await verifyNewOwnership(false);
   if(accept(Object.freeze({client,witness,state:rebuiltState,handoff,signal:controller.signal}))!==true)throw Error('Replacement ownership adoption refused.');
   transferred=true;
   client.off('error',lose);client.off('end',lose);
  }
  return Object.freeze({kind:transferred?'full-outage-new-writer-transferred':'full-outage-new-writer-handover-rehearsed',writerOwnershipTransferred:transferred,incidentDigest:evidence.incidentDigest,newGuardianEstablished:true,writerRetained:true,transactionFenceReleased:true,replacementExercised:typeof exerciseReplacement==='function',continuousWitnessVerified:false,accountingVerified:false,...blocked});
 }finally{
  if(!transferred){
   controller.abort();
   try{if(witness)await witness.close();else if(!guardianStarted)await guardian.end();}
   finally{try{await client.end();}finally{client.off('error',lose);client.off('end',lose);}}
  }
 }
}
