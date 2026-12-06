import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyInterruptedContinuation,interruptedPlanDigest} from '../scripts/interrupted-continuation-plan.mjs';
const h=c=>c.repeat(64);
function fixture(recorded,pending,committed){
 return [{journal:2,totalStages:21,recordedStages:recorded,lastDigest:h('a'),pendingStage:pending,pendingIntentDigest:pending===null?null:h('b')},{state:'observed',totalStages:21,committedStages:committed,receiptDigest:h('c'),pendingCommitObserved:pending!==null&&pending===committed,automaticReplayAllowed:false}];
}
test('classifies every possible protected journal boundary without granting authority',()=>{
 for(let n=0;n<=21;n++){
  const boundary=classifyInterruptedContinuation(...fixture(n,null,n));
  assert.equal(boundary.state,n===0?'initialization-not-entered-review':n===21?'all-transactions-committed-rehydrate-review':'recorded-boundary-review');
  assert.equal(boundary.nextStage,n===21?null:n+1);
  assert.equal(boundary.automaticReplayAllowed,false);
  assert.equal(boundary.startupAllowed,false);
  assert.equal(boundary.recoveryAllowed,false);
  assert.equal(boundary.fullSchemaVerified,false);
  assert.match(interruptedPlanDigest(boundary),/^[a-f0-9]{64}$/);
  if(n<21){
   const unresolved=classifyInterruptedContinuation(...fixture(n,n+1,n));
   assert.equal(unresolved.state,'unresolved-stage-effects');
   assert.equal(unresolved.nextStage,null);
   const committed=classifyInterruptedContinuation(...fixture(n,n+1,n+1));
   assert.equal(committed.state,n===20?'all-transactions-committed-rehydrate-review':'committed-stage-checkpoint-review');
   assert.equal(committed.nextStage,n===20?null:n+2);
   assert.notEqual(interruptedPlanDigest(unresolved),interruptedPlanDigest(committed));
   assert.equal(committed.startupAllowed,false);
  }
 }
});
test('legacy receipts, impossible counts and changed evidence never yield a runnable plan',()=>{
 const [p,r]=fixture(4,5,4);
 assert.equal(classifyInterruptedContinuation(p,{...r,totalStages:20}).state,'legacy-evidence-unavailable');
 assert.throws(()=>classifyInterruptedContinuation(p,{...r,committedStages:6}),/Inconsistent/);
 assert.throws(()=>classifyInterruptedContinuation(p,{...r,pendingCommitObserved:true}),/Inconsistent/);
 assert.throws(()=>classifyInterruptedContinuation({...p,pendingIntentDigest:null},r),/Inconsistent/);
 assert.throws(()=>classifyInterruptedContinuation(p,{...r,automaticReplayAllowed:true}),/Inconsistent/);
 assert.throws(()=>interruptedPlanDigest({...classifyInterruptedContinuation(p,r),startupAllowed:true}),/Invalid/);
});
