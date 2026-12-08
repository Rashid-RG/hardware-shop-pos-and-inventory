// Recovery after loss of both PostgreSQL sessions is not continuity.
// This protected review observes the returned database, never publishes
// a writer, modifies records, replays an operation or removes an incident.
import {withMaintenanceSession} from './database-maintenance-session.mjs';
import {withMaintenanceTableFence} from './database-maintenance-table-fence.mjs';
import {withExclusiveDesktopReview} from './desktop-exclusive-review.mjs';
import {verifyDesktopSessionDatabase} from './windows-desktop-session-checkpoint.mjs';
import {compareIdleProjection} from './desktop-idle-projection-baseline.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false};
const validObservation=o=>o?.state==='hydration-state-reconstruction-verified'&&o.queryCount===18&&o.observationVersion===2&&hex(o.observationDigest)&&o.stateReconstructed===true&&o.applicationHydrated===false&&o.startupAllowed===false&&o.recoveryAllowed===false&&o.automaticReplayAllowed===false;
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
   const projection=compareIdleProjection(baseline,a.observationDigest);
   return Object.freeze({schema:1,kind:'full-outage-idle-observation',incidentDigest:evidence.incidentDigest,checkpointDigest:evidence.checkpointDigest,observationDigest:a.observationDigest,queryCount:18,databaseIdentityMatched:true,exclusiveReviewCompleted:true,reconstructionMatched:true,continuousWitnessVerified:false,preOutageBaselineMatched:false,preOutageProjectionMatched:projection.matched,projectionBaselineStatus:projection.status,projectionBaselineDigest:projection.baselineDigest,accountingVerified:false,...blocked});
  }));
 });
}
// Fixed, bounded retry. A new dedicated client is supplied for each attempt.
// Never retry after local evidence changes; never treat timeout as permission.
export async function retryIdleOutageObservation({eligible,observe,intervalMs=3000,windowMs=120000,now=()=>performance.now(),wait=delay}){
 if(typeof eligible!=='function'||typeof observe!=='function'||typeof now!=='function'||typeof wait!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<1000||!Number.isSafeInteger(windowMs)||windowMs<intervalMs||windowMs>120000)throw Error('Invalid outage observation retry.');
 const start=now(),deadline=start+windowMs;
 if(!Number.isFinite(start))return null;
 for(let attempts=0;attempts<Math.ceil(windowMs/intervalMs)+1;attempts++){
  if(!eligible()||!Number.isFinite(now())||now()<start||now()>=deadline)return null;
  try{
   const result=await observe();
   if(!eligible()||now()>=deadline)return null;
   if(result?.kind==='full-outage-idle-observation'&&Object.entries(blocked).every(([k,v])=>result[k]===v))return result;
  }catch{/* Existing incident is retained on all failures. */}
  if(!eligible()||now()>=deadline)return null;
  await wait(Math.min(intervalMs,Math.max(0,deadline-now())));
 }
 return null;
}
