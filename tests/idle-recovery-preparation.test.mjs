import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareIdleRecovery} from '../scripts/idle-recovery-preparation.mjs';
const digest='a'.repeat(64),blocked={startupAllowed:false,recoveryAllowed:false,operationalReady:false,accountingVerified:false};
function fixture(){
 const calls=[],incident={state:'reconciliation-required',incidentDigest:digest,pid:42};
 const opts={inspect:async()=>incident,observe:async()=>{calls.push('observe');return {activity:'idle-observed',...blocked};},verifyDrain:async()=>{calls.push('drain');return {state:'retained-drain-verified',incidentDigest:digest,pid:42,...blocked};},review:async()=>{calls.push('review');return {schema:1,state:'protected-idle-observation',incidentDigest:digest,databaseIdentityMatched:true,drainedSessionMatched:true,exclusiveReviewCompleted:true,baselineRetained:true,baselineDigest:digest,tableCount:112,hydrationRehearsalMatched:true,hydrationQueryCount:18,hydrationReceiptDigest:digest,...blocked};}};
 return {opts,calls,incident};
}
test('idle preparation invokes protected stages in order, without authorization',async()=>{
 const {opts,calls}=fixture(),r=await prepareIdleRecovery(opts);
 assert.equal(r.state,'idle-preparation-verified');assert.deepEqual(calls,['observe','drain','review']);assert.equal(r.tableCount,112);assert.equal(r.automaticReplayAllowed,false);
 for(const key of Object.keys(blocked))assert.equal(r[key],false);
});
test('unknown or active incident never reaches protected review',async()=>{
 const {opts,calls}=fixture();opts.observe=async()=>({activity:'unsettled-or-unknown',...blocked});
 const r=await prepareIdleRecovery(opts);assert.equal(r.stage,'idle-evidence');assert.deepEqual(calls,[]);
});
test('unverified shutdown or competing writer cannot prepare',async()=>{
 const a=fixture();a.opts.verifyDrain=async()=>({state:'retained-drain-unverified',...blocked});assert.equal((await prepareIdleRecovery(a.opts)).stage,'protected-drain');assert.deepEqual(a.calls,['observe']);
 const b=fixture();b.opts.review=async()=>{throw Error('Writer held by another process');};assert.equal((await prepareIdleRecovery(b.opts)).stage,'replacement-writer-review');
});
test('incomplete hydration and changed incident remain locked',async()=>{
 const a=fixture(),old=a.opts.review;a.opts.review=async()=>({...await old(),hydrationQueryCount:17});assert.equal((await prepareIdleRecovery(a.opts)).state,'idle-preparation-blocked');
 const b=fixture(),review=b.opts.review;b.opts.review=async()=>{const r=await review();b.incident.incidentDigest='b'.repeat(64);return r;};assert.equal((await prepareIdleRecovery(b.opts)).stage,'replacement-writer-review');
});
test('rejects an overclaiming receipt, missing baseline, or missing incident',async()=>{
 for(const bad of [{operationalReady:true},{baselineRetained:false},{accountingVerified:true}]){
  const {opts}=fixture(),old=opts.review;opts.review=async()=>({...await old(),...bad});assert.equal((await prepareIdleRecovery(opts)).state,'idle-preparation-blocked');
 }
 const {opts,calls}=fixture();opts.inspect=async()=>({state:'absent'});assert.equal((await prepareIdleRecovery(opts)).stage,'incident');assert.deepEqual(calls,[]);
});

test('registered replacement preparation requires a verified receipt',async()=>{
 const {opts}=fixture();
 assert.equal((await prepareIdleRecovery({...opts,requireReplacement:true})).state,'idle-preparation-blocked');
 const review=opts.review;
 opts.review=async()=>({...await review(),replacementWriterVerified:true,replacementReceiptDigest:digest,handoffRehearsed:true,handoffReceiptDigest:digest});
 const result=await prepareIdleRecovery({...opts,requireReplacement:true});
 assert.equal(result.state,'idle-preparation-verified');
 assert.equal(result.replacementReceiptDigest,digest);
 assert.equal(result.operationalReady,false);
});

test('replacement receipt alone cannot satisfy handoff preparation',async()=>{
 const {opts}=fixture(),review=opts.review;
 opts.review=async()=>({...await review(),replacementWriterVerified:true,replacementReceiptDigest:digest});
 assert.equal((await prepareIdleRecovery({...opts,requireReplacement:true})).state,'idle-preparation-blocked');
});
