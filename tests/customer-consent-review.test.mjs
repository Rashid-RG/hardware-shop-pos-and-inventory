import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCustomerConsentReview,validConsentReviewKind} from '../backend/services/customerConsentReview.mjs';
const revision='12345678-1234-4123-8123-123456789abc';
function fixture(){
 const row={email:'customer@example.com',revision,kinds:['sales-return','payment-receipt'],overdue_days:7,incarnation:'2026-12-01',verified:true};
 const calls=[];let live=true,approved=true,mailbox=true;
 const db={async query(sql,args){assert.match(sql,/p.revision=\$3/);assert.deepEqual(args,['shop','customer',revision]);return {rows:[row]};}};
 const client={async customerVerification(a){calls.push(a.operation);assert.equal(a.operation,'inspect');return {state:'authorized',verified:mailbox};},async customerFinancial(a){calls.push(a.kind);assert.equal(a.operation,'inspect');return {state:await a.stillCurrent()?'authorized':'held-for-review'};}};
 const args={db,shopId:'shop',customerId:'customer',revision,kind:null,client,binding:{ownerId:'owner',installationId:'device',credentialId:'secret',email:'owner@example.com'},allowed:()=>live,guard:{authorizeConsent:async()=>approved}};
 return {row,calls,client,read:kind=>inspectCustomerConsentReview({...args,kind}),pause:()=>{live=false;},revoke:()=>{approved=false;},unverify:()=>{mailbox=false;}};
}
test('read-only handoff derives exact requested permissions from saved consent, contains no credential',async()=>{
 const f=fixture(),r=await f.read(null);assert.equal(r.state,'review');assert.equal(r.localVerified,true);assert.equal(r.reviewRequest.reviewed,false);
 assert.deepEqual(r.reviewRequest.requestedKinds,['customer-invoice-cancellation','customer-partial-return','customer-refund-payment','customer-payment-receipt','customer-fifo-receipt']);assert.equal(r.reviewRequest.email,'customer@example.com');assert.doesNotMatch(JSON.stringify(r),/secret|owner@example.com|challengeId/);
 assert.equal((await f.read('customer-refund-payment')).permission,'authorized');
 assert.deepEqual(f.calls,['inspect','inspect','customer-refund-payment']);
 assert.equal((await f.read('customer-invoice')).state,'held-for-review');assert.equal(validConsentReviewKind('arbitrary'),false);
});
test('missing local evidence or hosted verification cannot claim permission',async()=>{
 const f=fixture();f.revoke();assert.equal((await f.read('customer-refund-payment')).permission,'not-confirmed');assert.deepEqual(f.calls,['inspect']);
 const g=fixture();g.unverify();assert.equal((await g.read('customer-refund-payment')).permission,'not-confirmed');assert.deepEqual(g.calls,['inspect']);
 g.pause();assert.equal((await g.read(null)).state,'held-for-review');
});
test('changed saved revision/address during status check discards response',async()=>{
 const f=fixture();f.client.customerVerification=async()=>{f.row.email='new@example.com';return {state:'authorized',verified:true};};
 assert.equal((await f.read(null)).state,'held-for-review');
});
