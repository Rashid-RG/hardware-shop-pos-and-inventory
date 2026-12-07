import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyRetainedIncidentDrain} from '../scripts/verify-windows-incident-drain.mjs';
const incident={state:'reconciliation-required',pid:123,incidentDigest:'a'.repeat(64)};
function fixture({changed=false,stopped=true,locked=true}={}){
 let reads=0,checks=0;
 const native={withMutex:async fn=>fn(),assertMutex:async()=>locked,assertIncidentStopped:async b=>{checks++;assert.equal(b.pid,123);assert.equal(b.incidentDigest,incident.incidentDigest);return stopped;}};
 return {input:{native,readIncident:async()=>({...incident,...(++reads>1&&changed?{incidentDigest:'b'.repeat(64)}:{})})},checks:()=>checks};
}
test('retained incident drain is checked twice under native mutex, without restart authority',async()=>{
 const f=fixture(),r=await verifyRetainedIncidentDrain(f.input);
 assert.equal(r.state,'retained-drain-verified');assert.equal(f.checks(),2);
 for(const k of ['startupAllowed','recoveryAllowed','operationalReady'])assert.equal(r[k],false);
});
test('changed incident, live process or missing exclusion fail closed',async()=>{
 for(const options of [{changed:true},{stopped:false},{locked:false}])await assert.rejects(verifyRetainedIncidentDrain(fixture(options).input));
});
test('no incident does not qualify as verified drain',async()=>{
 const f=fixture();await assert.rejects(verifyRetainedIncidentDrain({...f.input,readIncident:async()=>({state:'absent'})}));
});
