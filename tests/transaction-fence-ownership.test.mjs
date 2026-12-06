import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyTransactionFenceOwnership} from '../backend/transactionFenceOwnership.mjs';
test('transaction fence proof uses the current PostgreSQL backend and shared lock', async()=>{
 await verifyTransactionFenceOwnership(async(sql,args)=>{
  assert.match(sql,/pid=pg_backend_pid\(\)/);assert.match(sql,/mode='ShareLock'/);assert.match(sql,/database=\(SELECT oid FROM pg_database WHERE datname=current_database\(\)\)/);assert.deepEqual(args,[1642958133,3]);
  return {rows:[{owned:true}]};
 });
});
test('missing, malformed or ambiguous transaction fence evidence is rejected',async()=>{
 for(const rows of [[],[{owned:false}],[{owned:'true'}],[{owned:true},{owned:true}]])await assert.rejects(verifyTransactionFenceOwnership(async()=>({rows})),/ownership not verified/);
});
test('database connection failure is not interpreted as a verified fence',async()=>{
 await assert.rejects(verifyTransactionFenceOwnership(async()=>{throw Error('connection lost');}),/connection lost/);
 await assert.rejects(verifyTransactionFenceOwnership(null),/query unavailable/);
});
