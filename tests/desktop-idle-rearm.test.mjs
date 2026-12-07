import test from 'node:test';
import assert from 'node:assert/strict';
import {createIdleRearmTracker} from '../scripts/desktop-idle-rearm.mjs';
const digest='a'.repeat(64),busy='b'.repeat(64);
const idle={digest,sequence:3,active:0,fault:false,phase:'idle'};
const rearmed={idleDigest:digest,idleSequence:3,busyDigest:busy,expectedBusyDigest:busy,sequence:4,active:0,fault:true,phase:'busy'};
function ready(){
 const t=createIdleRearmTracker();
 assert.equal(t.observe(idle),true);
 assert.equal(t.invalidate(idle),true);
 return t;
}
test('exact original idle checkpoint is eligible for one protected rearm only',()=>{
 const t=ready();
 assert.equal(t.consume(rearmed),true);
 assert.throws(()=>t.consume(rearmed),/cannot be rearmed/);
});
test('unobserved, active, busy or faulty state cannot be rearmed',()=>{
 for(const change of [{active:1},{phase:'busy'},{fault:true},{digest:'invalid'},{sequence:1}]){
  const t=createIdleRearmTracker();
  assert.equal(t.observe({...idle,...change}),false);
  assert.equal(t.invalidate(idle),false);
  assert.throws(()=>t.consume(rearmed));
 }
 const t=createIdleRearmTracker();
 assert.equal(t.invalidate(idle),false);
 assert.throws(()=>t.consume(rearmed));
});
test('new activity before or after invalidation cancels rearm eligibility',()=>{
 const a=createIdleRearmTracker();
 a.observe(idle);a.activity();assert.equal(a.invalidate(idle),false);
 assert.throws(()=>a.consume(rearmed));
 const b=ready();b.activity();assert.throws(()=>b.consume(rearmed));
});
test('a different idle digest or sequence invalidates the original observation',()=>{
 for(const change of [{digest:busy},{sequence:4}]){
  const t=createIdleRearmTracker();t.observe(idle);
  assert.equal(t.invalidate({...idle,...change}),false);
  assert.throws(()=>t.consume(rearmed));
 }
});
test('changed busy checkpoint, active operations and sequence gaps reject recovery permanently',()=>{
 for(const change of [{busyDigest:digest},{idleDigest:busy},{idleSequence:2},{sequence:5},{active:1},{fault:false},{phase:'idle'}]){
  const t=ready();assert.throws(()=>t.consume({...rearmed,...change}));
  assert.throws(()=>t.consume(rearmed));
 }
});
test('a second invalidation cannot silently reset an uncertain checkpoint',()=>{
 const t=ready();assert.equal(t.invalidate(idle),false);assert.throws(()=>t.consume(rearmed));
});
