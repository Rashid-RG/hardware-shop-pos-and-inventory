import test from 'node:test';
import assert from 'node:assert/strict';
import {activateDaily} from '../src/utils/driveActivation.mjs';
const ready={checked:true,installed:true,configured:true,ready:true,recoveryOnly:false,scheduleAvailable:true,schedulePolicy:'rolling-daily',scheduled:false};
function fixture(data){
 const calls=[];
 return {calls,send:async (path,opts)=>{
  assert.equal(opts.headers.Authorization,'Bearer example');
  calls.push([path,opts.body]);
  const value=data.shift();if(value instanceof Error)throw value;
  return {ok:!!value,json:async()=>value};
 }};
}
const ok={success:true},verified={...ready,firstVerified:true};
test('daily backup must be confirmed before reporting setup complete',async()=>{
 const {send,calls}=fixture([ready,ok,verified,ok,{...verified,scheduled:true}]);
 await activateDaily('example',send);
 assert.deepEqual(calls.filter(x=>x[1]).map(x=>x[0]),['/api/backup/cloud-run','/api/backup/cloud-schedule']);
 assert.deepEqual(JSON.parse(calls[3][1]),{confirmation:'ENABLE DAILY BACKUP'});
});
test('read-only, unknown, existing schedules and unverified uploads never enable scheduling',async()=>{
 for(const data of [[{...ready,recoveryOnly:true}],[{}],[{...ready,scheduled:true}],[ready,null],[ready,new Error('offline')],[ready,ok,ready],[ready,ok,{...verified,recoveryOnly:true}]]){
  const {send,calls}=fixture(data);
  await assert.rejects(activateDaily('example',send));
  assert.equal(calls.some(([p])=>p.endsWith('cloud-schedule')),false);
  assert.ok(calls.filter(([p])=>p.endsWith('cloud-run')).length<=1);
 }
});
test('do not retry or claim a schedule on ambiguous response',async()=>{
 const {send,calls}=fixture([ready,ok,verified,ok,verified]);
 await assert.rejects(activateDaily('example',send));
 assert.equal(calls.length,5);
});
test('first backup explains capacity refusals and never proceeds to scheduling',async()=>{
 for(const [code,message] of [['LOCAL_CAPACITY',/this computer/],['DRIVE_CAPACITY',/Drive storage/],['QUOTA_UNAVAILABLE',/connection/],['OTHER',/Drive request failed/]]){
  const paths=[];
  await assert.rejects(activateDaily('example',async path=>{
   paths.push(path);
   if(paths.length===1)return {ok:true,json:async()=>ready};
   return {ok:false,status:409,json:async()=>({success:false,code,error:'untrusted provider details'})};
  }),message);
  assert.deepEqual(paths,['/api/backup/cloud-readiness','/api/backup/cloud-run']);
 }
});
