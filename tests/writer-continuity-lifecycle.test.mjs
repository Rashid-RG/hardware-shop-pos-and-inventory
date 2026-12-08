import test from 'node:test';
import assert from 'node:assert/strict';
import {createWriterContinuityLifecycle} from '../scripts/writer-continuity-lifecycle.mjs';
function fixture(){
 const calls=[];
 const lifecycle=createWriterContinuityLifecycle();
 const witness={assertContinuous:async()=>true,close:async()=>{calls.push('close');}};
 const factory=async()=>{calls.push('start');return witness;};
 return {lifecycle,witness,factory,calls};
}
test('ordinary startup establishes one witness and closes it exactly once',async()=>{
 const f=fixture();
 assert.equal(await f.lifecycle.start(f.factory,()=>true),true);
 assert.equal(await f.lifecycle.start(f.factory,()=>true),true);
 assert.equal(await f.lifecycle.assertContinuous(),true);
 await Promise.all([f.lifecycle.close(),f.lifecycle.close()]);
 assert.deepEqual(f.calls,['start','close']);
 assert.equal(await f.lifecycle.assertContinuous(),false);
 assert.equal(await f.lifecycle.start(f.factory,()=>true),false);
});
test('ineligible startup does not create a witness',async()=>{
 const f=fixture();
 assert.equal(await f.lifecycle.start(f.factory,()=>false),false);
 assert.deepEqual(f.calls,[]);
});
test('eligibility lost during connection closes witness before publication',async()=>{
 const f=fixture();let eligible=true;
 assert.equal(await f.lifecycle.start(async()=>{eligible=false;return f.factory();},()=>eligible),false);
 assert.deepEqual(f.calls,['start','close']);
 assert.equal(await f.lifecycle.assertContinuous(),false);
});
test('shutdown waits for in-progress establishment and closes late witness',async()=>{
 const f=fixture();let complete;
 const gate=new Promise(resolve=>{complete=resolve;});
 const starting=f.lifecycle.start(async()=>{await gate;return f.factory();},()=>true);
 const closing=f.lifecycle.close();
 complete();
 assert.equal(await starting,false);await closing;
 assert.deepEqual(f.calls,['start','close']);
});
test('witness failure remains non-authorizing and does not prevent cleanup',async()=>{
 const f=fixture();
 await assert.rejects(f.lifecycle.start(async()=>{throw Error('Connection lost');},()=>true));
 assert.equal(await f.lifecycle.assertContinuous(),false);
 await f.lifecycle.close();
 assert.deepEqual(f.calls,[]);
});
test('concurrent startup calls share the same establishment',async()=>{
 const f=fixture();let complete;
 const gate=new Promise(resolve=>{complete=resolve;});
 const a=f.lifecycle.start(async()=>{await gate;return f.factory();},()=>true);
 const b=f.lifecycle.start(f.factory,()=>true);
 complete();assert.deepEqual(await Promise.all([a,b]),[true,true]);
 await f.lifecycle.close();assert.deepEqual(f.calls,['start','close']);
});
test('late verification cannot succeed after shutdown',async()=>{
 const f=fixture();let finish;
 f.witness.assertContinuous=()=>new Promise(resolve=>{finish=resolve;});
 await f.lifecycle.start(f.factory,()=>true);
 const checking=f.lifecycle.assertContinuous();
 await f.lifecycle.close();finish(true);
 assert.equal(await checking,false);
});

test('candidate scope binds the exact guardian and original writer',async()=>{
 const f=fixture();f.witness.owner={pid:10};f.witness.previous={pid:20};
 await f.lifecycle.start(f.factory,()=>true);
 const result=await f.lifecycle.observeCandidate(async scope=>{assert.equal(scope.guardian.pid,10);assert.equal(scope.previous.pid,20);assert.equal(await scope.assertContinuous(),true);return 'verified';});
 assert.equal(result,'verified');await f.lifecycle.close();
});
test('shutdown waits for active candidate cleanup and invalidates late result',async()=>{
 const f=fixture();await f.lifecycle.start(f.factory,()=>true);
 let enter,finish;
 const entered=new Promise(r=>{enter=r;}),gate=new Promise(r=>{finish=r;});
 const checking=f.lifecycle.observeCandidate(async scope=>{enter();await gate;assert.equal(await scope.assertContinuous(),false);f.calls.push('candidate-cleaned');return 'verified';});
 await entered;
 assert.equal(await f.lifecycle.observeCandidate(async()=>true),null);
 const closing=f.lifecycle.close();finish();
 assert.equal(await checking,null);await closing;assert.deepEqual(f.calls,['start','candidate-cleaned','close']);
});

test('lost witness can be replaced while the original writer remains eligible',async()=>{
 const lifecycle=createWriterContinuityLifecycle(),events=[];
 let lost=false,eligible=true;
 const first={isLost:()=>lost,assertContinuous:async()=>!lost,close:async()=>{events.push('old-close');}};
 const second={isLost:()=>false,assertContinuous:async()=>true,close:async()=>{events.push('new-close');}};
 let starts=0;const factory=async()=>{starts++;return starts===1?first:second;};
 assert.equal(await lifecycle.start(factory,()=>eligible),true);
 assert.equal(await lifecycle.start(factory,()=>eligible),true);
 assert.equal(starts,1);lost=true;
 assert.deepEqual(await Promise.all([lifecycle.start(factory,()=>eligible),lifecycle.start(factory,()=>eligible)]),[true,true]);
 assert.equal(starts,2);assert.deepEqual(events,['old-close']);
 eligible=false;assert.equal(await lifecycle.start(factory,()=>eligible),false);
 await lifecycle.close();assert.deepEqual(events,['old-close','new-close']);
});
test('loss of eligibility during old witness cleanup prevents replacement',async()=>{
 const lifecycle=createWriterContinuityLifecycle();let lost=false,eligible=true,starts=0,finish;
 const gate=new Promise(resolve=>{finish=resolve;});
 const factory=async()=>{starts++;return {isLost:()=>lost,assertContinuous:async()=>!lost,close:()=>gate};};
 await lifecycle.start(factory,()=>eligible);lost=true;
 const restarting=lifecycle.start(factory,()=>eligible);eligible=false;finish();
 assert.equal(await restarting,false);assert.equal(starts,1);await lifecycle.close();
});
test('candidate review cannot be displaced by a lost-witness refresh',async()=>{
 const lifecycle=createWriterContinuityLifecycle();let lost=false,starts=0,finish,entered;
 const gate=new Promise(r=>{finish=r;}),begin=new Promise(r=>{entered=r;});
 const factory=async()=>{starts++;return {isLost:()=>lost,assertContinuous:async()=>!lost,close:async()=>{}};};
 await lifecycle.start(factory,()=>true);
 const observation=lifecycle.observeCandidate(async()=>{entered();await gate;return 'observed';});
 await begin;lost=true;
 assert.equal(await lifecycle.start(factory,()=>true),false);
 assert.equal(starts,1);finish();assert.equal(await observation,null);
 await lifecycle.close();
});
