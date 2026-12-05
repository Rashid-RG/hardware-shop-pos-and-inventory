import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {retainProtectedIdleObservation,assertRetainedIdleObservation} from '../scripts/idle-incident-retention.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const fixture=t=>{
 const runtime=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-idle-retention-')));
 t.after(()=>fs.rmSync(runtime,{recursive:true,force:true}));
 const marker=path.join(runtime,'.ars-writer-loss.json');
 fs.writeFileSync(marker,'synthetic incident');
 const incidentDigest=hash(fs.readFileSync(marker));
 const baseline={schema:1,kind:'idle-incident-baseline',incidentDigest,tableCount:1,accountingVerified:false,startupAllowed:false,recoveryAllowed:false,operationalReady:false};
 const hydration={queryCount:18,observationVersion:2,observationDigest:'a'.repeat(64),stateReconstructed:true,baselineMatched:true,applicationHydrated:false,automaticReplayAllowed:false};
 return {runtime,incidentDigest,baseline,hydration,loaderDigest:'b'.repeat(64),scope:{assertActive:async()=>{}},assertNative:async()=>true,assertLoader:()=>{}};
};
test('protected retention is immutable and repeatable',async t=>{
 const f=fixture(t),first=await retainProtectedIdleObservation(f),again=await retainProtectedIdleObservation(f);
 assert.equal(first.baselinePreviouslyRetained,false);assert.equal(again.baselinePreviouslyRetained,true);
 assert.equal(first.baselineDigest,again.baselineDigest);assert.equal(first.hydrationReceiptDigest,again.hydrationReceiptDigest);
 assert.equal(assertRetainedIdleObservation({...f,retainedObservation:first}),true);
 await assert.rejects(retainProtectedIdleObservation({...f,hydration:{...f.hydration,observationDigest:'c'.repeat(64)}}),/receipt differs/);
 assert.equal(assertRetainedIdleObservation({...f,retainedObservation:first}),true);
});
test('retention fails closed after lost protection and cannot certify changed evidence',async t=>{
 const f=fixture(t);let checks=0;
 await assert.rejects(retainProtectedIdleObservation({...f,scope:{assertActive:async()=>{if(++checks>2)throw Error('Protection lost')}}}),/Protection lost/);
 const observed=await retainProtectedIdleObservation(f);
 const p=path.join(f.runtime,'idle-review-hydration-'+f.incidentDigest+'.json');
 fs.appendFileSync(p,'changed');
 assert.throws(()=>assertRetainedIdleObservation({...f,retainedObservation:observed}),/changed/);
 await assert.rejects(retainProtectedIdleObservation(f),/receipt differs/);
});
test('unsettled or authorizing evidence is never retained',async t=>{
 const f=fixture(t);
 await assert.rejects(retainProtectedIdleObservation({...f,baseline:{...f.baseline,recoveryAllowed:true}}),/unavailable/);
 await assert.rejects(retainProtectedIdleObservation({...f,hydration:{...f.hydration,queryCount:17}}),/unavailable/);
 await assert.rejects(retainProtectedIdleObservation({...f,assertNative:async()=>false}),/changed/);
 assert.equal(fs.readdirSync(f.runtime).length,1);
});
