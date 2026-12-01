import test from 'node:test';
import assert from 'node:assert/strict';
import {originalMixedRefundPlan} from '../backend/mixedCheckoutRefund.ts';
const snapshot={cash:20,bankTransfer:10,pendingCheques:30,otherCredit:40,outstandingAtIssue:70};
const payments=[{id:'checkout-payment-i-0',method:'Cash',amount:'20.00'},{id:'checkout-payment-i-1',method:'Bank Transfer',amount:'10.00'}];
test('refund only original immediate funds and cancel remaining debt',()=>{
 assert.deepEqual(originalMixedRefundPlan('i',100,snapshot,payments),{outstandingCents:7000,receivedCents:3000});
 assert.throws(()=>originalMixedRefundPlan('i',100,snapshot,[...payments,{id:'later',method:'Cash',amount:'1.00'}]),/Reconcile/);
 assert.throws(()=>originalMixedRefundPlan('i',100,snapshot,[payments[0],{...payments[1],amount:'11.00'}]),/Reconcile/);
 assert.throws(()=>originalMixedRefundPlan('i',100,{...snapshot,outstandingAtIssue:99},payments),/snapshot/);
});
