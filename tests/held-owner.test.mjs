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

import {sha256} from '../cloud/account-broker/google-identity.mjs';
async function resumeFixture(t){
 let clock=Math.floor(Date.now()/30000)*30000;
 t.mock.method(Date,'now',()=>clock);
 const f=await registeredFixture(t);
 await f.enroll({password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'fixture-drive'});
 const originAt=clock/1000,incidentAt=originAt+80,caseAt=originAt+180;
 f.env.HELD_OWNER_TEST='true';
 f.env.DELL_RESUME_TEST=await sha256(JSON.stringify(['ars-dell-test-1.1.10',requestDigest,caseAt,originAt]));
 const input={requestDigest,deviceId:f.deviceId,expectedEmail:f.expectedEmail,incidentAt,caseAt};
 clock+=360000;
 const start=async(extra={})=>{
  const flight=await f.first.client.beginDellResume({...input,...extra});
  await f.first.complete(flight);
  return flight;
 };
 return {...f,start,input,advance:(s=60)=>{clock+=s*1000;}};
}
test('Dell TEST decision binds original device, Google, phone and exact case, one use across sign-ins',async t=>{
 const f=await resumeFixture(t),before=structuredClone(f.first.records);
 const a=await f.start(),b=await f.start();
 const code=await f.otp();
 const results=await Promise.allSettled([a.confirm(code),b.confirm(code)]);
 const success=results.filter(x=>x.status==='fulfilled');
 assert.equal(success.length,1);
 assert.deepEqual(success[0].value,{action:'reconcile-dell-test-credit-v1',requestDigest,expiresAt:Date.now()/1000+90});
 f.advance();
 await assert.rejects((await f.start()).confirm(await f.otp()));
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM registered_recovery_claims').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM authorized_devices').get().n,1);
 assert.deepEqual(f.first.records,before);
});
test('different case, wrong device approval time, disabled flag, missing sign-in and expired request fail closed',async t=>{
 const f=await resumeFixture(t);
 const confirm=async extra=>(await f.start(extra)).confirm(await f.otp());
 await assert.rejects((await f.first.client.beginDellResume(f.input)).confirm(await f.otp()));
 await assert.rejects(confirm({requestDigest:'8'.repeat(64)}));
 await assert.rejects(confirm({caseAt:f.input.caseAt+1}));
 const pin=f.env.DELL_RESUME_TEST;
 delete f.env.DELL_RESUME_TEST;
 await assert.rejects(confirm());
 f.env.DELL_RESUME_TEST=pin;
 f.db.exec('UPDATE authorized_devices SET authorized_at=authorized_at-1');
 await assert.rejects(confirm());
 f.advance(604800);
 await assert.rejects(f.start());
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM registered_recovery_claims').get().n,0);
});
test('a phone enrolled after the incident or a revoked original device cannot authorize',async t=>{
 const f=await resumeFixture(t);
 const a=await f.start(),b=await f.start();
 f.db.prepare('UPDATE registered_recovery SET last_step=?').run(Math.floor(f.input.incidentAt/30)+1);
 await assert.rejects(a.confirm(await f.otp()));
 f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
 await assert.rejects(b.confirm(await f.otp()));
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM registered_recovery_claims').get().n,0);
});

// Include disposable owner archive acceptance in the Windows TEST job.
import './dell-owner-resume.mjs';
import './dell-owner-dialog.mjs';
import './dell-owner-input.mjs';
import './dell-owner-login.mjs';

import {owner112Device} from '../cloud/account-broker/held-challenge.mjs';
async function builtInFixture(t){
 const f=await resumeFixture(t);
 const {authorized_at}=f.db.prepare('SELECT authorized_at FROM authorized_devices').get();
 const enable=async()=>{f.env.OWNER_112_TEST_DEVICE=await owner112Device(f.deviceId,authorized_at);};
 const begin=(extra={})=>f.first.client.beginOwner112({...f.input,...extra});
 const start=async extra=>{
  const flight=await begin(extra);
  await f.first.complete(flight);
  return flight;
 };
 return {...f,enable,begin,start};
}
test('1.1.12 requires a separate explicit device opt-in, then authorizes one case without keys or device grants',async t=>{
 const f=await builtInFixture(t);
 await assert.rejects(f.first.client.checkOwner112(f.input),{reviewCode:'SERVICE-DISABLED'});
 await assert.rejects(f.begin(),{reviewCode:'SERVICE-DISABLED'});
 f.env.OWNER_112_TEST_DEVICE=f.env.DELL_RESUME_TEST;
 await assert.rejects(f.begin(),{reviewCode:'SERVICE-DISABLED'});
 delete f.env.DELL_RESUME_TEST;
 await f.enable();
 assert.deepEqual(await f.first.client.checkOwner112(f.input),{available:true,operationalReady:false});
 const a=await f.start(),b=await f.start({requestDigest:'8'.repeat(64)});
 const code=await f.otp();
 const outcomes=await Promise.allSettled([a.confirm(code),b.confirm(code)]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 const i=outcomes.findIndex(r=>r.status==='fulfilled');
 assert.deepEqual(outcomes[i].value,{action:'reconcile-windows-test-112',requestDigest:i?'8'.repeat(64):requestDigest,expiresAt:Date.now()/1000+90});
 f.advance();
 await assert.rejects((await f.start()).confirm(await f.otp()));
 assert.equal(f.db.prepare('SELECT count(*) n FROM registered_recovery_claims').get().n,1);
 assert.equal(f.db.prepare('SELECT count(*) n FROM authorized_devices').get().n,1);
});
test('1.1.12 refuses stale sign-ins, missing Google, disabled service, changed or revoked devices and post-incident phone',async t=>{
 const f=await builtInFixture(t);
 await f.enable();
 await assert.rejects((await f.begin()).confirm(await f.otp()));
 const pending=await f.start();
 delete f.env.OWNER_112_TEST_DEVICE;
 await assert.rejects(pending.confirm(await f.otp()));
 await f.enable();
 const stale=await f.start();
 f.advance(700);
 await assert.rejects(stale.confirm(await f.otp()));
 const a=await f.start(),b=await f.start(),c=await f.start();
 f.db.exec('UPDATE authorized_devices SET authorized_at=authorized_at-1');
 await assert.rejects(a.confirm(await f.otp()));
 f.db.exec('UPDATE authorized_devices SET authorized_at=authorized_at+1');
 f.db.prepare('UPDATE registered_recovery SET last_step=?').run(Math.floor(f.input.incidentAt/30)+1);
 await assert.rejects(b.confirm(await f.otp()));
 f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
 await assert.rejects(c.confirm(await f.otp()));
 assert.equal(f.db.prepare('SELECT count(*) n FROM registered_recovery_claims').get().n,0);
});
import './windows-owner-ui.mjs';
