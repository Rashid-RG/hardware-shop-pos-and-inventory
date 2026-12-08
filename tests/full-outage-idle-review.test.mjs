import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {retryIdleOutageObservation,retryIdleOutageObservationWhileEligible,observeFullOutageIdleDatabase} from '../scripts/full-outage-idle-review.mjs';
import {inspectProtectedStructuralCounts,recoveryChecks} from '../scripts/writer-loss-business-reconciliation.mjs';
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

test('long outage continues beyond the first window without granting operational authority',async()=>{
 let time=0,calls=0,active=0,maxActive=0;
 const result=await retryIdleOutageObservationWhileEligible({eligible:()=>true,observe:async()=>{calls++;active++;maxActive=Math.max(active,maxActive);try{return time>=150000?receipt:null;}finally{active--;}},intervalMs:3000,windowMs:120000,cooldownMs:30000,now:()=>time,wait:async n=>{time+=n;}});
 assert.deepEqual(result,receipt);assert.equal(time,150000);assert.equal(calls,41);assert.equal(maxActive,1);
});
test('long outage observation stops before another attempt if the incident changes during cooldown',async()=>{
 let time=0,calls=0,eligible=true;
 const result=await retryIdleOutageObservationWhileEligible({eligible:()=>eligible,observe:async()=>{calls++;return null;},intervalMs:1000,windowMs:2000,cooldownMs:3000,now:()=>time,wait:async n=>{time+=n;if(n===3000)eligible=false;}});
 assert.equal(result,null);assert.equal(calls,2);
});
test('observation does not accept a receipt after a nonfinite or backward clock reading',async()=>{
 for(const bad of [NaN,-1]){
  let time=0;
  const result=await retryIdleOutageObservation({eligible:()=>true,observe:async()=>{time=bad;return receipt;},intervalMs:1000,windowMs:2000,now:()=>time,wait:async n=>{time+=n;}});
  assert.equal(result,null);
 }
});

test('protected structural review checks each invoice, stock, payment and journal invariant',async()=>{
 const queries=[],events=[];
 const client={query:async sql=>{queries.push(sql);events.push('query');return {rows:[{n:sql===recoveryChecks.unbalancedJournals?'2':'0'}]};}};
 const report=await inspectProtectedStructuralCounts(client,async()=>{events.push('verify');});
 assert.deepEqual(queries,Object.values(recoveryChecks));
 assert.deepEqual(events,queries.flatMap(()=>['verify','query','verify']));
 assert.equal(report.state,'exceptions-detected');assert.equal(report.checks.unbalancedJournals,'2');
 assert.equal(report.accountingVerified,false);assert.equal(report.startupAllowed,false);assert.equal(report.recoveryAllowed,false);
});
test('clean structural counts are not accounting clearance and loss of scope aborts',async()=>{
 const client={query:async()=>({rows:[{n:'0'}]})};
 const report=await inspectProtectedStructuralCounts(client,async()=>{});
 assert.equal(report.state,'structural-checks-matched');assert.equal(report.accountingVerified,false);assert.equal(report.recoveryAllowed,false);
 let boundary=0;
 await assert.rejects(inspectProtectedStructuralCounts(client,async()=>{if(++boundary===2)throw Error('Protection lost');}),/Protection lost/);
 await assert.rejects(inspectProtectedStructuralCounts({query:async()=>({rows:[{n:'invalid'}]})},async()=>{}),/Invalid reconciliation count/);
});
