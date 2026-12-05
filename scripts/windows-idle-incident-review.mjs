// Protected, non-authorizing observation of a drained idle writer incident.
import {isDeepStrictEqual} from 'node:util';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function assertIdleReviewEvidence({incident,observation,drain,checkpoint,binding}={}){
 if(incident?.reason!=='writer-lease-lost'||incident.schema!==1||incident.reconciliationRequired!==true||!Number.isSafeInteger(incident.pid)||incident.pid<1||!hex(incident.digest))throw Error('Writer incident identity unavailable.');
 if(observation?.schema!==1||observation.kind!=='writer-loss-activity-observation'||observation.activity!=='idle-observed'||observation.pid!==incident.pid||observation.incidentDigest!==incident.digest||observation.startupAllowed!==false||observation.recoveryAllowed!==false||!hex(observation.checkpointDigest))throw Error('Idle evidence unavailable.');
 if(drain?.schema!==1||drain.kind!=='incident-session-drained'||drain.pid!==incident.pid||drain.incidentDigest!==incident.digest||drain.poolDrained!==true||drain.writerSessionClosed!==true||drain.ordinaryShutdownVerified!==false||drain.startupAllowed!==false||drain.recoveryAllowed!==false)throw Error('Protected drain unavailable.');
 if(!checkpoint||checkpoint.pid!==incident.pid||checkpoint.phase!=='idle'||checkpoint.schema!==1||checkpoint.kind!=='windows-desktop-session-checkpoint'||checkpoint.activationAllowed!==false||checkpoint.sequence!==observation.sequence||!Number.isSafeInteger(checkpoint.sequence)||checkpoint.sequence<2||!/^ars-pos-[a-f0-9]{32}$/.test(checkpoint.pipe||''))throw Error('Idle checkpoint identity unavailable.');
 const {schema,kind,pid,pipe,phase,sequence,activationAllowed,...actual}=checkpoint;
 if(!binding||!isDeepStrictEqual(actual,binding))throw Error('Registered installation binding changed.');
 return true;
}
export async function reviewDrainedIdleIncident({snapshot,assertNative,withProtection,verifyDatabase,captureBaseline}){
 let baseline;
 const checkNative=async()=>{if(await assertNative()!==true)throw Error('Native process exclusion unavailable.');};
 await checkNative();
 const first=await snapshot();assertIdleReviewEvidence(first);
 const unchanged=async()=>{const current=await snapshot();assertIdleReviewEvidence(current);if(!isDeepStrictEqual(first,current))throw Error('Incident evidence changed.');};
 await withProtection(async scope=>{
  await checkNative();await scope.assertActive();
  await verifyDatabase(first.binding);
  await unchanged();
  if(captureBaseline){
   await scope.assertActive();
   baseline=await captureBaseline(first,scope);
   if(baseline?.kind!=='idle-incident-baseline'||baseline.incidentDigest!==first.incident.digest||baseline.startupAllowed!==false||baseline.recoveryAllowed!==false||baseline.operationalReady!==false||baseline.accountingVerified!==false)throw Error('Invalid protected baseline.');
   await unchanged();await verifyDatabase(first.binding);
  }
  await scope.assertActive();
  await checkNative();await unchanged();
  await scope.assertActive();
 });
 await checkNative();await unchanged();
 return {schema:1,state:'protected-idle-observation',incidentDigest:first.incident.digest,databaseIdentityMatched:true,drainedSessionMatched:true,exclusiveReviewCompleted:true,...(baseline?{baseline}:{}),accountingVerified:false,startupAllowed:false,recoveryAllowed:false,operationalReady:false};
}
