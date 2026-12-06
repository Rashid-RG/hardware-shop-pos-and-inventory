import test from 'node:test';
import assert from 'node:assert/strict';
import {assertIdleReviewEvidence,reviewDrainedIdleIncident} from '../scripts/windows-idle-incident-review.mjs';
function fixture(){
 const digest='a'.repeat(64),binding={project:'registered',database:{database:'hardware_pos_ars'}};
 const checkpoint={schema:1,kind:'windows-desktop-session-checkpoint',pid:123,pipe:'ars-pos-'+'a'.repeat(32),phase:'idle',sequence:2,activationAllowed:false,...binding};
 return {incident:{schema:1,reason:'writer-lease-lost',reconciliationRequired:true,pid:123,digest},
 observation:{schema:1,kind:'writer-loss-activity-observation',activity:'idle-observed',pid:123,incidentDigest:digest,startupAllowed:false,recoveryAllowed:false,checkpointDigest:'b'.repeat(64),sequence:2},
 drain:{schema:1,kind:'incident-session-drained',pid:123,incidentDigest:digest,poolDrained:true,writerSessionClosed:true,ordinaryShutdownVerified:false,startupAllowed:false,recoveryAllowed:false},
 checkpoint,binding,instance:{schema:1,pid:123,pipe:checkpoint.pipe,project:binding.project,startedUtc:'638000000000000000'},instanceDigest:'1'.repeat(64),invalidatedCheckpoint:{...checkpoint,phase:'busy',sequence:3},invalidatedCheckpointDigest:'2'.repeat(64)};
}
function host(value){
 return {snapshot:async()=>structuredClone(value),assertNative:async()=>true,withProtection:async work=>work({assertActive:async()=>{}}),verifyDatabase:async()=>{}};
}
test('complete idle observation and protected drain can be reviewed but never activate',async()=>{
 const f=fixture();assert.equal(assertIdleReviewEvidence(f),true);
 const r=await reviewDrainedIdleIncident(host(f));
 assert.equal(r.exclusiveReviewCompleted,true);assert.equal(r.accountingVerified,false);assert.equal(r.startupAllowed,false);assert.equal(r.recoveryAllowed,false);assert.equal(r.operationalReady,false);
});
test('busy, missing drain, mismatched binding and interrupted-write incidents reject',()=>{
 for(const mutate of [f=>f.checkpoint.phase='busy',f=>f.drain.poolDrained=false,f=>f.binding.project='other',f=>f.incident.reason='interrupted-write',f=>f.observation.incidentDigest='c'.repeat(64)]){const f=fixture();mutate(f);assert.throws(()=>assertIdleReviewEvidence(f));}
});
test('native exclusion and database verification failures reject',async()=>{
 const f=fixture();await assert.rejects(reviewDrainedIdleIncident({...host(f),assertNative:async()=>false}));
 await assert.rejects(reviewDrainedIdleIncident({...host(f),verifyDatabase:async()=>{throw Error('wrong database')}}),/wrong database/);
});
test('evidence changes while protected reject',async()=>{
 const f=fixture();let calls=0;
 await assert.rejects(reviewDrainedIdleIncident({...host(f),snapshot:async()=>{const r=structuredClone(f);if(++calls>1)r.observation.checkpointDigest='d'.repeat(64);return r;}}),/changed/);
});

function baselineFor(f){
 return {schema:1,kind:'idle-incident-baseline',incidentDigest:f.incident.digest,accountingVerified:false,startupAllowed:false,recoveryAllowed:false,operationalReady:false,tableDigest:'e'.repeat(64)};
}
const hydration=()=>({state:'hydration-state-reconstruction-verified',queryCount:18,stateReconstructed:true,observationVersion:2,observationDigest:'f'.repeat(64),applicationHydrated:false,startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false});
test('read-only hydration is surrounded by matching protected fingerprints',async()=>{
 const f=fixture(),order=[];
 const r=await reviewDrainedIdleIncident({...host(f),captureBaseline:async()=>{order.push('fingerprint');return baselineFor(f)},rehearseHydration:async()=>{order.push('hydrate');return hydration()}});
 assert.deepEqual(order,['fingerprint','hydrate','fingerprint']);
 assert.equal(r.hydration.baselineMatched,true);
 assert.equal(r.hydration.applicationHydrated,false);
 assert.equal(r.startupAllowed,false);
 assert.equal(r.operationalReady,false);
});
test('changed fingerprints or a failed reconstruction reject the protected review',async()=>{
 const f=fixture();let scans=0;
 await assert.rejects(reviewDrainedIdleIncident({...host(f),captureBaseline:async()=>({...baselineFor(f),tableDigest:(++scans===1?'e':'d').repeat(64)}),rehearseHydration:async()=>hydration()}),/baseline changed/);
 await assert.rejects(reviewDrainedIdleIncident({...host(f),captureBaseline:async()=>baselineFor(f),rehearseHydration:async()=>({...hydration(),queryCount:17})}),/reconstruction unavailable/);
});
test('no protected work or no baseline never reports a successful rehearsal',async()=>{
 const f=fixture();
 await assert.rejects(reviewDrainedIdleIncident({...host(f),withProtection:async()=>{}}),/did not execute/);
 await assert.rejects(reviewDrainedIdleIncident({...host(f),rehearseHydration:async()=>hydration()}),/requires a protected baseline/);
});

test('retained process and exact invalidated checkpoint must match the observed idle session',()=>{
 for(const mutate of [f=>delete f.instance,f=>f.instance.pipe='ars-pos-'+'b'.repeat(32),f=>f.instance.pid=124,f=>f.instance.project='elsewhere',f=>f.instance.startedUtc='invalid',f=>delete f.instanceDigest,f=>delete f.invalidatedCheckpoint,f=>f.invalidatedCheckpoint.phase='idle',f=>f.invalidatedCheckpoint.sequence=4,f=>f.invalidatedCheckpoint.project='elsewhere',f=>f.invalidatedCheckpointDigest='invalid']){
  const f=fixture();mutate(f);assert.throws(()=>assertIdleReviewEvidence(f));
 }
});
test('retained process and invalidation evidence cannot change during a protected review',async()=>{
 for(const key of ['instanceDigest','invalidatedCheckpointDigest']){
  const f=fixture();let calls=0;
  await assert.rejects(reviewDrainedIdleIncident({...host(f),snapshot:async()=>{const next=structuredClone(f);if(++calls>1)next[key]='3'.repeat(64);return next;}}),/Incident evidence changed/);
 }
});

test('diagnostic receipt publication and final fingerprint run within protected review',async()=>{
 const f=fixture(),order=[];let held=false;
 const result=await reviewDrainedIdleIncident({...host(f),
  withProtection:async work=>{held=true;try{return await work({assertActive:async()=>assert.equal(held,true)})}finally{held=false;}},
  captureBaseline:async()=>{assert.equal(held,true);order.push('fingerprint');return baselineFor(f)},
  rehearseHydration:async()=>hydration(),
  retainObservation:async({baseline,hydration:h},scope)=>{await scope.assertActive();assert.equal(held,true);assert.equal(baseline.incidentDigest,f.incident.digest);assert.equal(h.baselineMatched,true);order.push('retain');return {baselineRetained:true,baselineDigest:'1'.repeat(64),hydrationReceiptDigest:'2'.repeat(64)};}
 });
 assert.deepEqual(order,['fingerprint','fingerprint','retain','fingerprint']);
 assert.equal(held,false);assert.equal(result.retainedObservation.baselineRetained,true);
 assert.equal(result.operationalReady,false);assert.equal(result.recoveryAllowed,false);
});
test('receipt failure, exclusion loss and changed final fingerprints cannot report success',async()=>{
 const f=fixture();let lost=false,scans=0;
 const base={...host(f),captureBaseline:async()=>baselineFor(f),rehearseHydration:async()=>hydration()};
 const receipt={baselineRetained:true,baselineDigest:'1'.repeat(64),hydrationReceiptDigest:'2'.repeat(64)};
 await assert.rejects(reviewDrainedIdleIncident({...base,retainObservation:async()=>{throw Error('Disk write failed')}}),/Disk write failed/);
 await assert.rejects(reviewDrainedIdleIncident({...base,retainObservation:async()=>({baselineRetained:true})}),/retention unavailable/);
 await assert.rejects(reviewDrainedIdleIncident({...base,withProtection:async work=>work({assertActive:async()=>{if(lost)throw Error('Protection lost')}}),retainObservation:async()=>{lost=true;return receipt;}}),/Protection lost/);
 await assert.rejects(reviewDrainedIdleIncident({...base,captureBaseline:async()=>({...baselineFor(f),tableDigest:(++scans>2?'d':'e').repeat(64)}),retainObservation:async()=>receipt}),/baseline changed/);
 await assert.rejects(reviewDrainedIdleIncident({...host(f),retainObservation:async()=>receipt}),/requires a protected hydration/);
});
