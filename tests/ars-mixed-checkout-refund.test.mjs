import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
const {originalMixedRefundPlan,collectedCreditRefundPlan,groupRefundAccounts,refundReviewFingerprint,verifyClearedRefundCheque}=await tsImport('../backend/mixedCheckoutRefund.ts',import.meta.url);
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

test('cleared cheque must reconcile exact receipt, invoice, dates and deposit history',()=>{
 const p={id:'cpay-cheque-q',method:'Cheque',amount:'25.00',day:'2026-12-02'};
 const q={id:'q',customer_id:'c',invoice_id:'i',historical_bill_id:null,status:'Cleared',payment_id:p.id,deposit_account_id:'bank',amount:p.amount,received_day:'2026-12-01',due_day:'2026-12-02'};
 const events=[{id:'r',previous_status:null,next_status:'Received',day:'2026-12-01'},{id:'d',previous_status:'Received',next_status:'Deposited',day:'2026-12-02'},{id:'c',previous_status:'Deposited',next_status:'Cleared',day:'2026-12-02'}];
 const evidence=verifyClearedRefundCheque(q,p,events,'c','i','2026-12-02');
 assert.equal(evidence.accountId,'bank');
 assert.deepEqual(collectedCreditRefundPlan('i',100,snapshot,[...payments,p],new Set([p.id])),{receivedCents:5500,outstandingCents:4500});
 for(const changed of [{...q,status:'Bounced'},{...q,invoice_id:'other'},{...q,amount:'24.00'},{...q,payment_id:'other'},{...q,historical_bill_id:'h'}])assert.throws(()=>verifyClearedRefundCheque(changed,p,events,'c','i','2026-12-02'),/reconciliation/);
 assert.throws(()=>verifyClearedRefundCheque(q,p,events.slice(1),'c','i','2026-12-02'),/reconciliation/);
 assert.throws(()=>verifyClearedRefundCheque(q,p,events.map(e=>e.id==='d'?{...e,day:'2026-12-01'}:e),'c','i','2026-12-02'),/reconciliation/);
 const groups=groupRefundAccounts([{...payments[1],accountId:'bank',day:p.day},{...p,accountId:'bank',chequeEvidence:evidence.evidence}]);
 assert.deepEqual(groups,[{accountId:'bank',method:'Bank Transfer',amountCents:3500n,chequeCents:2500n}]);
});
