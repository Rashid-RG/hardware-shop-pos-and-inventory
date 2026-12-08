import test from 'node:test';
import assert from 'node:assert/strict';
import {createContinuityStartupRetry} from '../scripts/writer-continuity-startup-retry.mjs';
test('failed startup establishment retries with cooldown and stops after success',async()=>{
 let time=1000,calls=0,errors=0;
 const retry=createContinuityStartupRetry({now:()=>time,eligible:()=>true,intervalMs:1000,onError:()=>errors++,establish:async()=>{calls++;if(calls===1)throw Error('Temporary connection failure');return true;}});
 assert.equal(await retry.tick(),false);
 time+=999;assert.equal(await retry.tick(),false);assert.equal(calls,1);
 time++;assert.equal(await retry.tick(),true);assert.equal(calls,2);assert.equal(errors,1);
 time+=10000;assert.equal(await retry.tick(),false);assert.equal(calls,2);
});
test('concurrent watchdog ticks share one establishment',async()=>{
 let calls=0,resolve;
 const retry=createContinuityStartupRetry({eligible:()=>true,establish:()=>{calls++;return new Promise(r=>resolve=r);}});
 const a=retry.tick(),b=retry.tick();
 assert.equal(a,b);assert.equal(calls,1);
 resolve(true);assert.equal(await a,true);assert.equal(await b,true);
});
test('incident or shutdown permanently cancels retry even if health later returns',async()=>{
 let healthy=true,calls=0,time=1000;
 const retry=createContinuityStartupRetry({now:()=>time,eligible:()=>healthy,establish:async()=>{calls++;return false;}});
 await retry.tick();healthy=false;await retry.tick();
 healthy=true;time+=60000;assert.equal(await retry.tick(),false);assert.equal(calls,1);
 const stopped=createContinuityStartupRetry({eligible:()=>true,establish:async()=>{calls++;return true;}});
 stopped.stop();assert.equal(await stopped.tick(),false);assert.equal(calls,1);
});
test('an in-flight attempt cannot report success after cancellation',async()=>{
 let resolve;
 const retry=createContinuityStartupRetry({eligible:()=>true,establish:()=>new Promise(r=>resolve=r)});
 const pending=retry.tick();retry.stop();resolve(true);
 assert.equal(await pending,false);assert.equal(await retry.tick(),false);
});
test('backward clock adjustment does not cause a retry storm',async()=>{
 let time=10000,calls=0;
 const retry=createContinuityStartupRetry({eligible:()=>true,now:()=>time,intervalMs:1000,establish:async()=>{calls++;return false;}});
 await retry.tick();time=100;await retry.tick();time=1099;await retry.tick();assert.equal(calls,1);
 time=1100;await retry.tick();assert.equal(calls,2);
});

test('startup failure reports the original error and remains retryable',async()=>{
 const failure=new Error('Temporary guardian connection failure');
 let time=1000,calls=0;
 const reported=[];
 const retry=createContinuityStartupRetry({now:()=>time,intervalMs:1000,eligible:()=>true,onError:error=>reported.push(error),establish:async()=>{if(++calls===1)throw failure;return true;}});
 assert.equal(await retry.tick(),false);
 assert.deepEqual(reported,[failure]);
 time+=1000;
 assert.equal(await retry.tick(),true);
 assert.equal(calls,2);
});
test('default error callback permits safe retry without an operator prompt',async()=>{
 let time=1000,calls=0;
 const retry=createContinuityStartupRetry({now:()=>time,intervalMs:1000,eligible:()=>true,establish:async()=>{if(++calls===1)throw Error('Temporary failure');return true;}});
 assert.equal(await retry.tick(),false);
 time+=1000;
 assert.equal(await retry.tick(),true);
 assert.equal(calls,2);
});

test('registered healthy maintenance rechecks at bounded intervals after success and stops on incident',async()=>{
 let now=1000,healthy=true,calls=0;
 const retry=createContinuityStartupRetry({now:()=>now,eligible:()=>healthy,intervalMs:1000,keepChecking:true,establish:async()=>{calls++;return true;}});
 assert.equal(await retry.tick(),true);
 now+=999;assert.equal(await retry.tick(),false);assert.equal(calls,1);
 now++;assert.equal(await retry.tick(),true);assert.equal(calls,2);
 healthy=false;now+=1000;assert.equal(await retry.tick(),false);
 healthy=true;now+=1000;assert.equal(await retry.tick(),false);assert.equal(calls,2);
});
