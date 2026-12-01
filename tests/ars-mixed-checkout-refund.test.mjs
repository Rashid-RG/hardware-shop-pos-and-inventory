import test from 'node:test';
import assert from 'node:assert/strict';
import {originalMixedRefundPlan,collectedCreditRefundPlan,groupRefundAccounts,refundReviewFingerprint} from '../backend/mixedCheckoutRefund.ts';
const snapshot={cash:20,bankTransfer:10,pendingCheques:30,otherCredit:40,outstandingAtIssue:70};
const payments=[{id:'checkout-payment-i-0',method:'Cash',amount:'20.00'},{id:'checkout-payment-i-1',method:'Bank Transfer',amount:'10.00'}];
test('refund only original immediate funds and cancel remaining debt',()=>{
 assert.deepEqual(originalMixedRefundPlan('i',100,snapshot,payments),{outstandingCents:7000,receivedCents:3000});
 assert.throws(()=>originalMixedRefundPlan('i',100,snapshot,[...payments,{id:'later',method:'Cash',amount:'1.00'}]),/Reconcile/);
 assert.throws(()=>originalMixedRefundPlan('i',100,snapshot,[payments[0],{...payments[1],amount:'11.00'}]),/Reconcile/);
 assert.throws(()=>originalMixedRefundPlan('i',100,{...snapshot,outstandingAtIssue:99},payments),/snapshot/);
});

test('later verified collections and fully settled credit invoices refund only collected funds',()=>{
 const later={id:'later',method:'Cash',amount:'15.00'};
 assert.deepEqual(collectedCreditRefundPlan('i',100,snapshot,[...payments,later]),{receivedCents:4500,outstandingCents:5500});
 assert.deepEqual(collectedCreditRefundPlan('i',100,undefined,[{...later,amount:'100.00'}]),{receivedCents:10000,outstandingCents:0});
 assert.throws(()=>collectedCreditRefundPlan('i',100,snapshot,[...payments,{...later,amount:'71.00'}]),/exceed/);
 assert.throws(()=>collectedCreditRefundPlan('i',100,snapshot,[...payments,{...later,method:'Cheque'}]),/Reconcile/);
 assert.throws(()=>collectedCreditRefundPlan('i',100,snapshot,[...payments,later,later]),/Reconcile/);
 assert.throws(()=>collectedCreditRefundPlan('i',100,snapshot,[payments[0],later]),/Reconcile/);
});
test('same-account refund checks aggregate funds and stale reviews differ',()=>{
 const rows=[{...payments[0],accountId:'cash',day:'2026-12-01'},{...payments[1],accountId:'bank',day:'2026-12-01'},{id:'later',method:'Cash',amount:'15.00',accountId:'cash',day:'2026-12-02'}];
 assert.deepEqual(groupRefundAccounts(rows).map(g=>g.amountCents),[1000n,3500n]);
 const plan=collectedCreditRefundPlan('i',100,snapshot,rows);
 const hash=refundReviewFingerprint('s','i',plan,rows);
 assert.equal(hash,refundReviewFingerprint('s','i',plan,[...rows].reverse()));
 assert.notEqual(hash,refundReviewFingerprint('s','i',plan,rows.map(r=>r.id==='later'?{...r,accountId:'other'}:r)));
 assert.notEqual(hash,refundReviewFingerprint('other','i',plan,rows));
 assert.throws(()=>groupRefundAccounts([{...rows[0]},{...rows[1],accountId:'cash'}]),/methods/);
});
