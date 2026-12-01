import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {startProtectionHeartbeat} from '../scripts/protection-heartbeat.mjs';
test('repeated gate observation never overlaps',async()=>{
 let calls=0,active=0,loss=0;
 const h=startProtectionHeartbeat({intervalMs:2,timeoutMs:200,observe:async()=>{assert.equal(++active,1);calls++;await sleep(8);active--;return true;},onLoss:()=>loss++});
 try{await sleep(55);assert.ok(calls>=2);assert.equal(loss,0);}finally{h.stop();}
 await sleep(20);const last=calls;await sleep(20);assert.equal(calls,last);
});
test('negative or rejected observation permanently stops heartbeat',async()=>{
 for(const failure of [async()=>false,async()=>{throw Error('connection lost');}]){
  let calls=0,loss=0;
  const h=startProtectionHeartbeat({intervalMs:2,timeoutMs:100,observe:async()=>{calls++;return failure();},onLoss:()=>loss++});
  try{await sleep(30);assert.equal(loss,1);assert.equal(calls,1);}finally{h.stop();}
 }
});
test('stalled observation aborts once; late successful response cannot revive scope',async()=>{
 let resolve,calls=0,loss=0;
 const pending=new Promise(r=>{resolve=r;});
 const h=startProtectionHeartbeat({intervalMs:2,timeoutMs:15,observe:()=>{calls++;return pending;},onLoss:()=>loss++});
 try{await sleep(50);assert.equal(loss,1);resolve(true);await sleep(25);assert.equal(calls,1);assert.equal(loss,1);}finally{h.stop();}
});
test('normal closure cancels outstanding observation deadline without false loss',async()=>{
 let started,loss=0;
 const ready=new Promise(r=>{started=r;});
 const h=startProtectionHeartbeat({intervalMs:2,timeoutMs:30,observe:()=>{started();return new Promise(()=>{});},onLoss:()=>loss++});
 // Keep the test process alive despite the deliberately unref'ed heartbeat.
 await Promise.race([ready,sleep(100).then(()=>{throw Error('heartbeat did not begin');})]);
 h.stop();await sleep(50);assert.equal(loss,0);
});
