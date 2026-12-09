import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runInvoiceEmailWorker} from '../backend/services/businessEmailWorker.mjs';
import {createManagedOutboxAdapter} from '../backend/services/managedOutboxAdapter.mjs';
import {renderManagedNotification} from '../cloud/mail-relay/worker.mjs';
import {prepareManagedProviderRequest} from '../cloud/mail-relay/brevo-provider.mjs';

for(const kind of ['supplier-payment','purchase-order-created']){
 for(const mode of ['offline','success','ambiguous','restored','wrong-owner']){
  test(kind+' managed delivery: '+mode,async()=>{
   const calls=[];
   const binding={credentialId:randomUUID(),ownerRevision:randomUUID(),ownerId:'owner-1',installationId:'device-1',email:'owner@example.com'};
   const event={kind,id:'source-1',shopId:'shop-1',reference:'REF-1',supplierName:'A & B',date:'2026-12-10',amount:100,...(kind==='supplier-payment'?{method:'Cash'}:{}),note:'private'};
   const job={id:'event-owner:'+kind+':source-1',invoice_id:kind+':source-1',shop_id:event.shopId,owner_revision:binding.ownerRevision,recipient:mode==='wrong-owner'?'other@example.com':binding.email,attempt_id:'attempt-1',snapshot:{schema:2,shopName:'ARS',event}};
   const db={async query(sql,args){
    if(sql.startsWith('WITH candidate')){calls.push('claim');return {rows:[job]};}
    if(sql.includes("SET state='sending'")){calls.push('intent');return {rowCount:1};}
    if(args?.length===4){calls.push(args[2]);return {rowCount:1};}
    calls.push('recover');return {rowCount:0};
   }};
   let submitted;
   const client={
    async inspectCredential(){calls.push('verify');if(mode==='offline')throw Error('offline');return {state:'authorized',ownerId:binding.ownerId,installationId:binding.installationId};},
    async submitNotification(payload){
     calls.push('submit');submitted=payload;
     const {rendered}=renderManagedNotification(payload.kind,payload.snapshot);
     prepareManagedProviderRequest({authorizedRecipient:binding.email,sender:'sender@example.com',kind:payload.kind,rendered});
     if(mode==='ambiguous')throw Error('disconnect');
     return {state:'accepted'};
    }
   };
   const result=await runInvoiceEmailWorker({db,allowed:()=>true,transport:null,managed:createManagedOutboxAdapter({client,binding}),reserveDelivery:async()=>{calls.push('reserve');return mode!=='restored';},render:()=>{throw Error('Unexpected PDF');}});
   const expected={
    offline:['retry',['recover','claim','verify','queued']],
    success:['accepted',['recover','claim','verify','intent','reserve','submit','accepted']],
    ambiguous:['uncertain',['recover','claim','verify','intent','reserve','submit','uncertain']],
    restored:['uncertain',['recover','claim','verify','intent','reserve','uncertain']],
    'wrong-owner':['retry',['recover','claim','queued']]
   }[mode];
   assert.equal(result,expected[0]);
   assert.deepEqual(calls,expected[1]);
   if(mode==='success'||mode==='ambiguous'){
    assert.equal(submitted.expectedEmail,binding.email);
    assert.equal(submitted.expectedOwnerId,binding.ownerId);
    assert.equal(submitted.expectedInstallationId,binding.installationId);
    assert.equal(submitted.kind,kind);
    assert.equal(submitted.snapshot.event.note,undefined);
    assert.equal(submitted.snapshot.event.shopId,undefined);
    assert.equal(submitted.snapshot.event.supplierName,'A & B');
    assert.equal(submitted.snapshot.attachment,undefined);
   }else assert.equal(submitted,undefined);
  });
 }
}
