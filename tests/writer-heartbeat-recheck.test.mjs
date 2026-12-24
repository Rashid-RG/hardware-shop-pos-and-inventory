import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmIdleWriterHeartbeat} from '../scripts/writer-heartbeat-recheck.mjs';
const timeout=()=>Error('Query read timeout');
test('idle query timeout can recover only with same-session ownership confirmed',async()=>{
 let calls=0,retries=0;
 assert.equal(await confirmIdleWriterHeartbeat(async()=>{if(++calls===1)throw timeout();return true;},{eligible:()=>true,onRetry:()=>retries++}),true);
 assert.equal(calls,2);assert.equal(retries,1);
});
test('no retry for explicit missing lock, real error or existing failure',async()=>{
 let retries=0;const opts={eligible:()=>true,onRetry:()=>retries++};
 assert.equal(await confirmIdleWriterHeartbeat(async()=>false,opts),false);
 await assert.rejects(confirmIdleWriterHeartbeat(async()=>{throw Error('Connection terminated');},opts));
 await assert.rejects(confirmIdleWriterHeartbeat(async()=>{throw timeout();},{...opts,eligible:()=>false}));
 assert.equal(retries,0);
});
test('second timeout or concurrent failure cannot clear an incident',async()=>{
 let calls=0,eligible=true;
 await assert.rejects(confirmIdleWriterHeartbeat(async()=>{calls++;throw timeout();},{eligible:()=>true,onRetry:()=>{}}));
 assert.equal(calls,2);
 calls=0;
 assert.equal(await confirmIdleWriterHeartbeat(async()=>{if(++calls===1)throw timeout();eligible=false;return true;},{eligible:()=>eligible,onRetry:()=>{}}),false);
});

test('a probe started during active work cannot retry even after work settles',async()=>{
 let idle=false,calls=0,retries=0;
 await assert.rejects(confirmIdleWriterHeartbeat(async()=>{calls++;idle=true;throw timeout();},{eligible:()=>idle,onRetry:()=>retries++}));
 assert.equal(calls,1);assert.equal(retries,0);
});

test('a completed mutation during a delayed heartbeat forbids a retry',async()=>{
 let epoch=0n,calls=0,retries=0;
 await assert.rejects(confirmIdleWriterHeartbeat(async()=>{calls++;epoch++;throw timeout();},{eligible:()=>true,activityEpoch:()=>epoch,onRetry:()=>retries++}));
 assert.equal(calls,1);assert.equal(retries,0);
});
test('activity during the retry itself cannot authorize a healthy result',async()=>{
 let epoch=0n,calls=0;
 assert.equal(await confirmIdleWriterHeartbeat(async()=>{if(++calls===1)throw timeout();epoch++;return true;},{eligible:()=>true,activityEpoch:()=>epoch,onRetry:()=>{}}),false);
});

test('scheduled work can defer during a live writer check, including failed checks',async()=>{
 const {createWriterReadSingleFlight}=await import('../scripts/writer-heartbeat-recheck.mjs');
 const check=createWriterReadSingleFlight(),client={};
 for(const ok of [true,false]){
  const task=check(client,async()=>{if(!ok)throw Error('lost');return true;});
  assert.equal(check.pending(client),true);
  assert.equal(check.pending({}),false);
  if(ok)await task;else await assert.rejects(task,/lost/);
  assert.equal(check.pending(client),false);
 }
});

import {confirmRegisteredIdleWriterHeartbeat as registered} from '../scripts/writer-heartbeat-recheck.mjs';
const idle = () => ({eligible:()=>true,onRetry:()=>{},idleCheckpoint:()=>'a'.repeat(64),now:()=>60000,lastVerifiedAt:1000,wait:async()=>{}});

test('wake after a long idle gap can survive five delayed reads without changing writer',async()=>{
 let calls=0,pauses=0;
 assert.equal(await registered(async()=>{if(++calls<6)throw timeout();return true;},
  {...idle(),onRetry:()=>pauses++}),true);
 assert.equal(calls,6);
 assert.equal(pauses,1);
});
test('an ownership response spanning sleep must be confirmed again before reopening',async()=>{
 let clock=60000,calls=0,paused=false;
 const ok=await registered(async()=>{
  if(++calls===1){clock+=3600000;return true;}
  assert.ok(paused);return false;
 },{...idle(),lastVerifiedAt:59000,now:()=>clock,onRetry:()=>{paused=true;}});
 assert.equal(ok,false);
 assert.equal(calls,2);
});
test('timeouts remain bounded and an unproven desktop never gets the wake extension',async()=>{
 for(const [options,budget] of [[{},6],[{lastVerifiedAt:59000},4],[{idleCheckpoint:()=>undefined},2],[{eligible:()=>false},1]]){
  let calls=0;
  await assert.rejects(registered(async()=>{calls++;throw timeout();},{...idle(),...options}),/Query read timeout/);
  assert.equal(calls,budget);
 }
});
test('wake grace stops on changed checkpoint, completed activity, lost session or lock denial',async()=>{
 for(const failure of ['checkpoint','activity','transport','denied']){
  let calls=0,epoch=0n,digest='a'.repeat(64);
  const result=registered(async()=>{
   if(++calls<=4)throw timeout();
   if(failure==='checkpoint')digest='b'.repeat(64);
   if(failure==='activity')epoch++;
   if(failure==='transport')throw Error('session ended');
   return failure!=='denied';
  },{...idle(),idleCheckpoint:()=>digest,activityEpoch:()=>epoch});
  if(failure==='transport')await assert.rejects(result,/session ended/);
  else assert.equal(await result,false);
  assert.equal(calls,5);
 }
});

test('a timeout delivered at resume gets a fresh window even on the last pre-sleep read',async()=>{
 for(const [limit,wasChecking] of [[4,false],[6,true]]){
  let clock=60000,calls=0,pauses=0;
  const waits=[];
  const result=await registered(async()=>{
   calls++;
   if(calls===limit)clock+=3600000;
   if(calls<limit+6)throw timeout();
   return true;
  },{...idle(),lastVerifiedAt:wasChecking?1000:59000,now:()=>clock,onRetry:()=>pauses++,wait:async ms=>{waits.push(ms);clock+=ms;}});
  assert.equal(result,true);
  assert.equal(calls,limit+6);
  assert.deepEqual(waits.slice(-5),[1000,2000,4000,8000,12000]);
  assert.equal(pauses,1);
 }
});

test('wake pause precedes reads and survives only the original idle checkpoint',async()=>{
 for(const condition of ['activity','shutdown','changed','lost-checkpoint']){
  let paused=false,active=false,digest='b'.repeat(64),epoch=0n,calls=0;
  const result=await registered(async()=>{assert.ok(paused);calls++;throw timeout();},{
   ...idle(),eligible:()=>!active,idleCheckpoint:()=>digest,activityEpoch:()=>epoch,onRetry:()=>{paused=true;},
   wait:async()=>{
    if(condition==='shutdown')active=true;
    if(condition==='activity')epoch++;
    if(condition==='changed')digest='a'.repeat(64);
    if(condition==='lost-checkpoint')digest=undefined;
   }
  });
  assert.equal(result,false);
  assert.equal(calls,1);
 }
});

test('a change while the first post-wake query is running invalidates the answer',async()=>{
 let epoch=0n;
 assert.equal(await registered(async()=>{epoch++;return true;},{...idle(),activityEpoch:()=>epoch}),false);
});

test('busy and unverified desktops never accept a pre-sleep answer as current',async()=>{
 for(const mode of [{eligible:()=>false},{idleCheckpoint:()=>undefined}]){
  let clock=60000;
  assert.equal(await registered(async()=>{clock+=120000;return true;},{...idle(),...mode,now:()=>clock}),false);
 }
});

test('repeated suspend and clock reversal cannot create an endless recovery loop',async()=>{
 let clock=60000,calls=0;
 const ok=await registered(async()=>{calls++;clock+=calls%2?30000:-30000;return true;},{...idle(),now:()=>clock});
 assert.equal(ok,false);assert.equal(calls,12);
});

test('sleep during the final backoff restarts the wake window once, ordinary waits do not',async()=>{
 for(const suspend of [false,true]){
  let clock=60000,calls=0,waits=0;
  const result=registered(async()=>{
   if(++calls<11)throw timeout();
   return true;
  },{...idle(),now:()=>clock,wait:async ms=>{
   clock+=ms;
   if(++waits===5&&suspend)clock+=3600000;
  }});
  if(suspend)assert.equal(await result,true);
  else await assert.rejects(result,/Query read timeout/);
  assert.equal(calls,suspend?11:6);
 }
});

test('cumulative idle timeouts use only the remaining wake reads and retain original evidence',async()=>{
 for(const outcome of ['owned','denied','timeout','changed','transport']){
  let clock=60000,calls=0,pauses=0,epoch=0n;
  const waits=[];
  const result=registered(async()=>{
   calls++;
   if(calls<=4||outcome==='timeout'){clock+=5000;throw timeout();}
   if(outcome==='transport')throw Error('session ended');
   return outcome==='owned';
  },{...idle(),now:()=>clock,lastVerifiedAt:59000,activityEpoch:()=>epoch,
    onRetry:()=>pauses++,wait:async ms=>{
     assert.equal(pauses,1);
     waits.push(ms);clock+=ms;
     if(outcome==='changed')epoch++;
    }});
  if(outcome==='timeout')await assert.rejects(result,/Query read timeout/);
  else if(outcome==='transport')await assert.rejects(result,/session ended/);
  else assert.equal(await result,outcome==='owned');
  assert.equal(calls,outcome==='timeout'?6:outcome==='changed'?2:5);
  assert.deepEqual(waits,outcome==='changed'?[2000]:outcome==='timeout'?[2000,4000,8000,12000]:[2000,4000,8000]);
  assert.equal(pauses,1);
 }
});

test('long idle wake has a bounded extra window only on explicit opt-in',async()=>{
 for(const successAt of [7,8,9,10]){
  let calls=0,clock=60000,pauses=0;
  const waits=[];
  const check=registered(async()=>{
   if(++calls===successAt)return true;
   clock+=5000;throw timeout();
  },{...idle(),now:()=>clock,allowSlowWake:()=>true,onRetry:()=>pauses++,wait:async ms=>{waits.push(ms);clock+=ms;}});
  if(successAt===10)await assert.rejects(check,/Query read timeout/);
  else assert.equal(await check,true);
  assert.equal(calls,Math.min(9,successAt));
  assert.equal(pauses,1);
  assert.deepEqual(waits,[1000,2000,4000,8000,12000,10000,15000,20000].slice(0,calls-1));
 }
});

test('ordinary timeouts, planned waits and reversed clocks cannot earn extra reads',async()=>{
 for(const lastVerifiedAt of [59000,61000,30001]){
  let calls=0,clock=60000;
  await assert.rejects(registered(async()=>{calls++;clock+=5000;throw timeout();},{
   ...idle(),lastVerifiedAt,now:()=>clock,allowSlowWake:()=>true,wait:async ms=>{clock+=ms;}
  }),/Query read timeout/);
  assert.equal(calls,6);
 }
});

test('long suspension during a read or scheduled wait permits fresh idle retries',async()=>{
 for(const during of ['read','wait']){
  let calls=0,clock=60000;
  assert.equal(await registered(async()=>{
   if(++calls===1&&during==='read')clock+=3600000;
   if(calls<8)throw timeout();
   return true;
  },{...idle(),lastVerifiedAt:50000,now:()=>clock,allowSlowWake:()=>true,
   wait:async ms=>{clock+=ms+(calls===1&&during==='wait'?3600000:0);}
  }),true);
  assert.equal(calls,8);
 }
});

test('extended wake stops on close, activity, changed evidence, denial or transport failure',async()=>{
 for(const reason of ['close','mutation','checkpoint','denied','disconnect']){
  let calls=0,changed=false;
  const result=registered(async()=>{
   if(++calls<=6)throw timeout();
   if(reason==='disconnect')throw Error('connection ended');
   return reason!=='denied';
  },{...idle(),allowSlowWake:()=>!(changed&&reason==='close'),
   activityEpoch:()=>changed&&reason==='mutation'?1n:0n,
   idleCheckpoint:()=>(changed&&reason==='checkpoint'?'b':'a').repeat(64),
   wait:async()=>{if(calls===6)changed=true;}});
  if(reason==='disconnect')await assert.rejects(result,/connection ended/);
  else assert.equal(await result,false);
  assert.equal(calls,['denied','disconnect'].includes(reason)?7:6);
 }
});

test('a first success crossing the previous verification deadline needs a fresh reply',async()=>{
 let calls=0,clock=60000,paused=false;
 assert.equal(await registered(async()=>{
  if(++calls===1){clock+=7500;return true;}
  assert.equal(paused,true);return false;
 },{...idle(),lastVerifiedAt:59000,now:()=>clock,onRetry:()=>{paused=true;}}),false);
 assert.equal(calls,2);
});

test('one last closing read cannot cross sleep, changed activity or a changed checkpoint',async()=>{
 for(const change of ['sleep','activity','checkpoint','reopened','error']){
  let calls=0,closing=false,clock=60000,epoch=0n,digest='a'.repeat(64);
  const check=registered(async()=>{
   if(++calls<=6)throw timeout();
   if(change==='sleep')clock+=3600000;
   if(change==='activity')epoch++;
   if(change==='checkpoint')digest='b'.repeat(64);
   if(change==='reopened')closing=false;
   if(change==='error')throw Error('connection ended');
   return true;
  },{...idle(),now:()=>clock,activityEpoch:()=>epoch,idleCheckpoint:()=>digest,
   wait:async()=>{if(calls===6)closing=true;},
   allowSlowWake:()=>!closing,closingIdle:()=>closing});
  if(change==='error')await assert.rejects(check,/connection ended/);
  else assert.equal(await check,false);
  assert.equal(calls,7);
 }
});
