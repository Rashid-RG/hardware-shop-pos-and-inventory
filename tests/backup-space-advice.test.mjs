import test from 'node:test';
import assert from 'node:assert/strict';
import {backupSpaceAdvice} from '../src/utils/backupSpaceAdvice.mjs';
const g=2**30;
const advice=(free,need,allowed=free>=need)=>backupSpaceAdvice({totalBytes:330*g,availableBytes:Math.floor(free*g),detail:{capacity:{allowed,requiredBytes:Math.floor(need*g)}}});
test('space warning explains the local margin even when remote verification passed',()=>{
 assert.match(advice(25.1,5),/7.6% free.*fits.*8 GiB/);
 assert.match(advice(33,33),/10% free.*fits/);
 assert.doesNotMatch(advice(33,33),/to clear/);
});
test('insufficient, inconsistent or missing capacity never promises a usable backup',()=>{
 assert.match(advice(2,5),/Free at least 3 GiB/);
 for(const value of [advice(1,5,true),advice(5,2,false),backupSpaceAdvice(null),advice(0,0)])assert.match(value,/could not be confirmed/);
});
