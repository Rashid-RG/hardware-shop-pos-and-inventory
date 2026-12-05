import test from 'node:test';
import assert from 'node:assert/strict';
import {assertIdleReviewEvidence,reviewDrainedIdleIncident} from '../scripts/windows-idle-incident-review.mjs';
function fixture(){
 const digest='a'.repeat(64),binding={project:'registered',database:{database:'hardware_pos_ars'}};
 return {incident:{schema:1,reason:'writer-lease-lost',reconciliationRequired:true,pid:123,digest},
 observation:{schema:1,kind:'writer-loss-activity-observation',activity:'idle-observed',pid:123,incidentDigest:digest,startupAllowed:false,recoveryAllowed:false,checkpointDigest:'b'.repeat(64),sequence:2},
 drain:{schema:1,kind:'incident-session-drained',pid:123,incidentDigest:digest,poolDrained:true,writerSessionClosed:true,ordinaryShutdownVerified:false,startupAllowed:false,recoveryAllowed:false},
 checkpoint:{schema:1,kind:'windows-desktop-session-checkpoint',pid:123,pipe:'ars-pos-'+'a'.repeat(32),phase:'idle',sequence:2,activationAllowed:false,...binding},binding};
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
