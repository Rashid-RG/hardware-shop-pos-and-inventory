import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopConnectionStatus} from '../scripts/desktop-connection-presentation.mjs';
const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',businessTrafficAllowed:true,operationalReady:true};
test('only verified operational readiness restores the healthy presentation',()=>{
 assert.equal(desktopConnectionStatus(true,ready),'ready');
 assert.equal(desktopConnectionStatus(true,ready,'recovery-required'),'ready');
 for(const key of Object.keys(ready))assert.notEqual(desktopConnectionStatus(true,{...ready,[key]:undefined}),'ready');
 assert.notEqual(desktopConnectionStatus(false,ready),'ready');
});
test('protected preflight readiness is not normal billing readiness',()=>{
 assert.equal(desktopConnectionStatus(true,{...ready,businessTrafficAllowed:false,operationalReady:false}),'protected');
 assert.equal(desktopConnectionStatus(false,{status:'maintenance'}),'protected');
});
test('temporary checks are distinguished from genuine recovery',()=>{
 assert.equal(desktopConnectionStatus(false,{database:'connection-checking'}),'checking');
 assert.equal(desktopConnectionStatus(false,{database:'recovery-required'}),'recovery-required');
 assert.equal(desktopConnectionStatus(false,null),'unavailable');
});
test('unknown or degraded results cannot erase known incident protection',()=>{
 for(const response of [null,{}, {database:'connection-checking'},{status:'maintenance'},{...ready,operationalReady:false}]){
  assert.equal(desktopConnectionStatus(false,response,'recovery-required'),'recovery-required');
 }
 assert.equal(desktopConnectionStatus(true,{...ready,businessTrafficAllowed:false},'recovery-required'),'recovery-required');
});
