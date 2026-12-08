import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {retryIdleOutageObservation,observeFullOutageIdleDatabase} from '../scripts/full-outage-idle-review.mjs';
const receipt={kind:'full-outage-idle-observation',startupAllowed:false,recoveryAllowed:false,operationalReady:false,businessTrafficAllowed:false,automaticReplayAllowed:false};
test('waits for the database to return and retains only non-authorizing observation',async()=>{
 let time=0,calls=0;
 const r=await retryIdleOutageObservation({eligible:()=>true,observe:async()=>{if(++calls<3)throw Error('Offline');return receipt;},intervalMs:1000,windowMs:5000,now:()=>time,wait:async n=>{time+=n;}});
 assert.deepEqual(r,receipt);assert.equal(calls,3);
});
test('stops at the deadline and on incident or shutdown change',async()=>{
 let time=0,calls=0;
 const config={eligible:()=>true,observe:async()=>{calls++;return null;},intervalMs:1000,windowMs:3000,now:()=>time,wait:async n=>{time+=n;}};
 assert.equal(await retryIdleOutageObservation(config),null);assert.equal(calls,3);
 time=0;calls=0;let eligible=true;
 assert.equal(await retryIdleOutageObservation({...config,eligible:()=>eligible,observe:async()=>{calls++;eligible=false;return receipt;}}),null);assert.equal(calls,1);
});
test('no publication or replay result can be accepted',async()=>{
 let time=0;
 assert.equal(await retryIdleOutageObservation({eligible:()=>true,observe:async()=>({...receipt,startupAllowed:true}),intervalMs:1000,windowMs:2000,now:()=>time,wait:async n=>{time+=n;}}),null);
 await assert.rejects(observeFullOutageIdleDatabase({evidence:{state:'unknown'}}),/Bound idle outage evidence/);
});

test('projection comparison cannot substitute for full pre-outage or accounting verification',()=>{
 const source=String.raw`preOutageBaselineMatched:false,preOutageProjectionMatched:projection.matched`;
 assert.ok(readFileSync(new URL('../scripts/full-outage-idle-review.mjs',import.meta.url),'utf8').includes(source));
});
