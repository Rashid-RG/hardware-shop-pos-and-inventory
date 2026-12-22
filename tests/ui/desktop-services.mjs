import assert from 'node:assert/strict';
import {desktopFlow} from './desktop-flow.mjs';
import {invoiceSetupStep} from '../../backend/services/productionInvoiceEnrollment.mjs';
import {discoverAccountRecoveryBackups} from '../../scripts/account-recovery-discovery.mjs';

// Replace only the desktop HTTP boundary and external devices. Every action
// below is allowlisted. No project path, Drive client or restore API is used.
export async function invoiceDesktop(options,mailbox,approve){
 const calls=[];
 await desktopFlow('invoice',{},async(method,path,body)=>{
  if(path==='/api/admin/business-email'&&method==='GET')
   return {data:{email:options.owner.email,invoiceSetupId:options.profile.scope.setupId,verified:true,enabled:true}};
  if(path==='/fixture/mailbox'&&method==='GET')return {data:{code:mailbox()}};
  if(path==='/fixture/operator'&&method==='POST'){approve();return {data:{}};}
  assert.equal(path,'/api/admin/business-email/invoice-setup');
  assert.equal(method,'POST');
  assert.ok(body.currentPassword==='fixture-password');
  calls.push(body.action);
  const data=await invoiceSetupStep(options,body);
  if(body.action==='enable'){
   assert.deepEqual(data,{state:'active'});
   return {disconnect:true}; // Local enrollment committed before connection loss.
  }
  return {data};
 });
 assert.deepEqual(calls,['request','confirm','review','check','check','enable','status']);
}

export async function recoveryDesktop({first,second,credentials,deviceId,expectedEmail,recoveryCode,keys}){
 const stem='ars-hardware_pos_ars-20261209-120000-000-'+'a'.repeat(32)+'-v2-with-uploads';
 let original=false,reads=0,retries=0,prepared=0,revoked=0;
 await desktopFlow('recovery',{deviceId,recoveryCode},async(method,path,b)=>{
  if(path==='/fixture/original'&&method==='POST'){original=true;return {data:{}};}
  const localId=original?credentials.deviceId:deviceId;
  if(path==='/api/admin/cloud-account'&&method==='GET')
   return {data:{available:true,email:expectedEmail,devices:[{deviceId:localId,expiresAt:2000000000}]}};
  assert.equal(method,'POST');
  assert.equal(b.deviceId,localId);
  assert.ok(b.currentPassword==='fixture-password');
  if(!original&&path==='/api/admin/cloud-account/connect-recovery'){
   assert.equal(b.confirmation,'CONNECT ORIGINAL READ ONLY');
   reads++;
   const read=second.recoverKeys({deviceId,expectedEmail,recoveryCode:b.recoveryCode});
   if(reads===1){
    await assert.rejects(read);
    return {status:409,data:{error:'Recovery denied'}};
   }
   const recovered=await read;
   assert.ok(Object.keys(keys).every(k=>keys[k]===recovered[k]));
   const discovery=await discoverAccountRecoveryBackups({listSets:async()=>[stem],
    now:()=>Date.parse('2026-12-10T00:00:00Z'),
    assertCurrent:async()=>!!await second.inspectDevice({deviceId,expectedEmail})});
   assert.equal(discovery.state,'candidate-found');
   return {data:{connected:true,recoveryOnly:true,operationalRecoveryAuthorized:reads===2,discovery}};
  }
  if(!original&&path==='/api/admin/cloud-account/prepare-discovered-recovery'){
   assert.equal(b.stem,stem);assert.equal(b.trustedBackupConfirmed,true);
   assert.equal(b.confirmation,'PREPARE TRUSTED RECOVERY COPY');
   prepared++;
   return {status:409,data:{error:'Selection expired'}};
  }
  if(original&&path==='/api/admin/cloud-account/retry-recovery'){
   assert.equal(b.confirmation,'SAVED OFFLINE RECOVERY CODE');
   assert.ok(!('recoveryCode' in b));
   const data=await first.retryEnvelopePublication(credentials);
   assert.equal(data.readBackVerified,true);
   return {data:++retries===1?{stored:true}:data};
  }
  if(original&&path==='/api/admin/cloud-account/devices')return {data:await first.listOtherDevices(credentials)};
  if(original&&path==='/api/admin/cloud-account/revoke'){
   assert.equal(b.targetDeviceId,deviceId);assert.equal(b.confirmation,'REVOKE '+deviceId);
   revoked++;
   return {data:await first.revokeDevice({...credentials,targetDeviceId:deviceId,stillCurrent:async()=>true})};
  }
  assert.fail('Unexpected desktop route');
 });
 assert.deepEqual({reads,retries,prepared,revoked},{reads:3,retries:2,prepared:1,revoked:1});
}
