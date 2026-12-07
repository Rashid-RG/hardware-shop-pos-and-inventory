import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmRegisteredIdleWriterHeartbeat} from '../scripts/writer-heartbeat-recheck.mjs';
const timeout=()=>Error('Query read timeout'),digest='a'.repeat(64);
const opts=()=>({eligible:()=>true,onRetry:()=>{},activityEpoch:()=>0n,idleCheckpoint:()=>digest});
test('a registered idle writer survives three delayed ownership reads on the same session',async()=>{
 let calls=0,retries=0;
 const result=await confirmRegisteredIdleWriterHeartbeat(async()=>{if(++calls<4)throw timeout();return true;},{...opts(),onRetry:()=>retries++});
 assert.equal(result,true);assert.equal(calls,4);assert.equal(retries,1);
});
test('wake retry remains bounded and rejects actual connection or ownership loss',async()=>{
 let calls=0;
 await assert.rejects(confirmRegisteredIdleWriterHeartbeat(async()=>{calls++;throw timeout();},opts()));
 assert.equal(calls,4);
 calls=0;await assert.rejects(confirmRegisteredIdleWriterHeartbeat(async()=>{calls++;throw Error('Connection terminated');},opts()));assert.equal(calls,1);
 calls=0;assert.equal(await confirmRegisteredIdleWriterHeartbeat(async()=>{calls++;return false;},opts()),false);assert.equal(calls,1);
});
test('changed checkpoint or transaction epoch ends an extended wake retry',async()=>{
 for(const mode of ['checkpoint','epoch','busy']){
  let checkpoint=digest,epoch=0n,idle=true,calls=0;
  await assert.rejects(confirmRegisteredIdleWriterHeartbeat(async()=>{calls++;if(mode==='checkpoint')checkpoint='b'.repeat(64);if(mode==='epoch')epoch++;if(mode==='busy')idle=false;throw timeout();},{...opts(),eligible:()=>idle,activityEpoch:()=>epoch,idleCheckpoint:()=>checkpoint}));
  assert.equal(calls,1);
 }
});
test('without a durable idle checkpoint the original two-attempt bound remains',async()=>{
 let calls=0;await assert.rejects(confirmRegisteredIdleWriterHeartbeat(async()=>{calls++;throw timeout();},{...opts(),idleCheckpoint:()=>undefined}));assert.equal(calls,2);
});
test('successful retry is not accepted after activity or checkpoint change',async()=>{
 let calls=0,checkpoint=digest;
 assert.equal(await confirmRegisteredIdleWriterHeartbeat(async()=>{if(++calls===1)throw timeout();checkpoint='b'.repeat(64);return true;},{...opts(),idleCheckpoint:()=>checkpoint}),false);
});
