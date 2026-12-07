import test from 'node:test';
import assert from 'node:assert/strict';
import {compareIdleReplacement} from '../scripts/idle-replacement-comparison.mjs';
const digest='a'.repeat(64),blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false};
function fixture(){
 const baseline={schema:1,kind:'idle-incident-baseline',incidentDigest:digest,evidenceDigest:digest,tableDigest:digest,catalogDigest:digest,sequenceDigest:digest,uploadsDigest:digest,tableCount:112,...blocked};
 const hydration={queryCount:18,observationVersion:2,observationDigest:digest,baselineMatched:true,stateReconstructed:true,applicationHydrated:false,automaticReplayAllowed:false};
 const rebuilt={state:{products:[]},observation:{...hydration,state:'hydration-state-reconstruction-verified',...blocked}};
 const input={baseline,hydration,capture:async()=>({...baseline}),reconstruct:async()=>rebuilt,assertActive:async()=>{}};
 return {input,rebuilt};
}
test('matching protected replacement reconstructs state without authorizing it',async()=>{
 const {input,rebuilt}=fixture();
 assert.equal(await compareIdleReplacement(input),rebuilt);
 assert.equal(rebuilt.observation.recoveryAllowed,false);
});
test('changed table, catalog, sequence, uploads or incident evidence prevents reconstruction',async()=>{
 for(const key of ['tableDigest','catalogDigest','sequenceDigest','uploadsDigest','evidenceDigest']){
  const {input}=fixture();let called=false;
  input.capture=async()=>({...input.baseline,[key]:'b'.repeat(64)});
  input.reconstruct=async()=>{called=true;};
  await assert.rejects(compareIdleReplacement(input),/baseline differs/);assert.equal(called,false);
 }
});
test('data change after reconstruction is rejected',async()=>{
 const {input}=fixture();let calls=0;
 input.capture=async()=>({...input.baseline,tableDigest:++calls===1?digest:'b'.repeat(64)});
 await assert.rejects(compareIdleReplacement(input),/baseline differs/);
});
test('different hydration or overclaiming readiness is rejected',async()=>{
 for(const patch of [{observationDigest:'b'.repeat(64)},{queryCount:17},{applicationHydrated:true},{recoveryAllowed:true}]){
  const {input,rebuilt}=fixture();
  input.reconstruct=async()=>({...rebuilt,observation:{...rebuilt.observation,...patch}});
  await assert.rejects(compareIdleReplacement(input),/hydration differs/);
 }
});
test('loss of protection during comparison fails closed',async()=>{
 const {input}=fixture();let calls=0;
 input.assertActive=async()=>{if(++calls===3)throw Error('lost fence');};
 await assert.rejects(compareIdleReplacement(input),/lost fence/);
});
