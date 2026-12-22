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
const idle = () => ({eligible:()=>true,onRetry:()=>{},idleCheckpoint:()=>'a'.repeat(64),now:()=>60000,lastVerifiedAt:1000});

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
