import test from 'node:test';
import assert from 'node:assert/strict';
import {registeredFixture} from './registered-recovery-fixture.mjs';

const requestDigest='7'.repeat(64);
async function setup(t,enroll=true){
 let at=Math.floor(Date.now()/30000)*30000;
 t.mock.method(Date,'now',()=>at);
 const f=await registeredFixture(t);
 if(enroll)await f.enroll({password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'fixture-drive'});
 f.env.HELD_OWNER_TEST='true';
 const incidentAt=at/1000+35;
 at+=90000;
 const begin=(extra={})=>f.first.client.beginHeldOwnerReview({requestDigest,incidentAt,deviceId:f.deviceId,expectedEmail:f.expectedEmail,...extra});
 const start=async(extra={})=>{
  const flight=await begin(extra);
  await f.first.complete(flight);
  return flight;
 };
 return {...f,begin,start,advance:()=>{at+=700000;}};
}
test('registered owner confirms a single incident without escrow release, new device or billing authority',async t=>{
 const f=await setup(t),before=structuredClone(f.first.records);
 const flight=await f.start(),other=await f.start(),otp=await f.otp();
 const result=await flight.confirm(otp);
 assert.deepEqual(result,{requestDigest,ownerVerified:true,operationalRecoveryAuthorized:false});
 await assert.rejects(flight.confirm(otp));
 await assert.rejects(other.confirm(otp));
 assert.deepEqual(f.first.records,before);
 assert.equal(f.db.prepare('SELECT count(*) n FROM registered_recovery_claims').get().n,1);
 assert.equal(f.db.prepare('SELECT count(*) n FROM authorized_devices').get().n,1);
});
test('no phone enrollment or incorrect local owner cannot start',async t=>{
 const f=await setup(t,false);
 await assert.rejects(f.begin());
 await assert.rejects(f.begin({expectedEmail:'other@example.com'}));
});
test('missing Google confirmation, invalid code and post-incident device fail closed',async t=>{
 const f=await setup(t),otp=await f.otp();
 await assert.rejects((await f.begin()).confirm(otp));
 const wrong=await f.start();
 await assert.rejects(wrong.confirm('00000x'));
 await assert.rejects((await f.start({incidentAt:1})).confirm(otp));
 const bad=await f.start();
 const wrongCode=['000000','000001','000002'].find(x=>x!==otp);
 const previous=await f.otp(-1);
 await assert.rejects(bad.confirm(wrongCode===previous?'000002':wrongCode));
 assert.equal(f.db.prepare('SELECT count(*) n FROM registered_recovery_claims').get().n,0);
});
test('disabled feature, revoked original device and expired sign-in fail closed',async t=>{
 const f=await setup(t),a=await f.start(),b=await f.start(),c=await f.start();
 delete f.env.HELD_OWNER_TEST;
 await assert.rejects(a.confirm(await f.otp()));
 f.env.HELD_OWNER_TEST='true';
 f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
 await assert.rejects(b.confirm(await f.otp()));
 f.advance();
 await assert.rejects(c.confirm(await f.otp()));
});

import {makeSupportRequest,supportRequestDigest} from '../scripts/writer-loss-support-approval.mjs';
import {startOwnerObservation} from '../scripts/held-owner-review.mjs';
const denied={approvalGranted:false,independenceVerified:false,accountingVerified:false,
 startupAllowed:false,recoveryAllowed:false,automaticReplayAllowed:false,businessTrafficAllowed:false,operationalReady:false};
for(const changed of [false,true])test('owner recheck keeps billing paused, evidence changed = '+changed,async t=>{
 const f=await setup(t);
 const request=makeSupportRequest({incidentDigest:requestDigest,evidenceDigest:requestDigest,archiveSha256:requestDigest,
  backupInventoryDigest:requestDigest,releaseDigest:requestDigest,database:{database:'hardware_pos_ars',systemIdentifier:'123',databaseOid:'23'},
  operator:{id:'fixture',revisionDigest:requestDigest}});
 const credential={email:f.expectedEmail},calls=[];
 const inspect=async input=>{
  calls.push(input.action);
  assert.equal(input.action,'compare-owner');
  assert.deepEqual(input.request,request);
  return {...denied,state:'held-owner-request-matched',requestDigest:changed&&calls.length>1?'0'.repeat(64):supportRequestDigest(request),
   incidentAt:Math.floor(Date.now()/1000)-50};
 };
 const ui=await startOwnerObservation({broker:f.first.client,reference:requestDigest,deviceId:f.deviceId,request,credential,inspect});
 await f.first.complete(ui);
 const check=ui.confirm(await f.otp(),credential);
 if(changed)await assert.rejects(check);
 else assert.deepEqual(await check,{...denied,state:'owner-identity-observed',activity:'unsettled-or-unknown'});
 await assert.rejects(ui.confirm(await f.otp(),credential));
 assert.deepEqual(calls,['compare-owner','compare-owner']);
});
