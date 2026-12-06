import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyReadinessDatabase} from '../scripts/desktop-readiness-database.mjs';
test('registered desktop health polling never starts a business-pool transaction',async()=>{
 const calls=[];
 await verifyReadinessDatabase({registeredDesktop:true,verifyWriter:async()=>{calls.push('writer');return true},probePool:async()=>{throw Error('unexpected pool transaction')}});
 assert.deepEqual(calls,['writer']);
});
test('non-desktop readiness retains pool probe and subsequent ownership check',async()=>{
 const calls=[];
 await verifyReadinessDatabase({registeredDesktop:false,verifyWriter:async()=>{calls.push('writer');return true},probePool:async()=>calls.push('pool')});
 assert.deepEqual(calls,['writer','pool','writer']);
});
test('ownership or connection failures are never readiness success',async()=>{
 for(const registeredDesktop of [true,false]){
  let calls=0;
  await assert.rejects(verifyReadinessDatabase({registeredDesktop,verifyWriter:async()=>false,probePool:async()=>calls++}),/Writer readiness unavailable/);
  assert.equal(calls,0);
 }
 await assert.rejects(verifyReadinessDatabase({registeredDesktop:false,verifyWriter:async()=>true,probePool:async()=>{throw Error('pool unavailable')}}),/pool unavailable/);
 let checked=0;
 await assert.rejects(verifyReadinessDatabase({registeredDesktop:false,verifyWriter:async()=>++checked===1,probePool:async()=>{}}),/Writer readiness unavailable/);
});
