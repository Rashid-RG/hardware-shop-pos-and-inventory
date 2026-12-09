import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverAccountRecoveryBackups} from '../scripts/account-recovery-discovery.mjs';
const now=()=>Date.parse('2026-12-09T18:00:00Z');
const stem=(day,tail='with-uploads',id='a')=>'ars-hardware_pos_ars-202612'+day+'-120000-000-'+id.repeat(32)+'-v2-'+tail;
const old=stem('07'),latest=stem('09');
const args={now,assertCurrent:async()=>true};
test('discovery pins newest complete-format candidate without granting restore authority',async()=>{
 const r=await discoverAccountRecoveryBackups({...args,listSets:async()=>[old,latest,latest]});
 assert.deepEqual(r,{state:'candidate-found',count:2,candidate:{stem:latest,capturedAt:'2026-12-09T12:00:00.000Z',includesUploads:true,verification:'not-tested'},operationalRecoveryAuthorized:false});
});
test('ambiguity, unknown capture dates, future dates and newest incomplete copy require review',async()=>{
 for(const sets of [[old,latest,stem('09','with-uploads','b')],[latest,'ars-unknown-with-uploads'],[latest,stem('10')],[old,stem('09','database-only')],[old,latest.replace('-v2-','-')]]){
  const r=await discoverAccountRecoveryBackups({...args,listSets:async()=>sets});
  assert.equal(r.state,'review-required');assert.equal(r.operationalRecoveryAuthorized,false);assert.equal(Object.hasOwn(r,'candidate'),false);
 }
});
test('no backups, malformed listing and listing failure stay non-authorizing',async()=>{
 for(const [listSets,state] of [[async()=>[],'no-backups'],[async()=>['../unsafe'],'review-required'],[async()=>null,'review-required'],[async()=>{throw Error('network');},'discovery-unavailable']]){
  assert.deepEqual(await discoverAccountRecoveryBackups({...args,listSets}),{state,operationalRecoveryAuthorized:false});
 }
});
test('authorization is checked before and after listing and before returning candidate',async()=>{
 for(const stopAt of [1,2,3]){
  let checks=0,listed=0;
  const r=await discoverAccountRecoveryBackups({now,assertCurrent:async()=>++checks!==stopAt,listSets:async()=>{listed++;return [latest];}});
  assert.deepEqual(r,{state:'authorization-changed',operationalRecoveryAuthorized:false});
  assert.equal(listed,stopAt===1?0:1);
 }
});
