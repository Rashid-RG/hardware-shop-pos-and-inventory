import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileRefundPayments} from '../backend/services/customerRefundEmailSource.mjs';
const invoice={id:'inv',total:'100.00',method:'Credit Account',day:'2026-12-01'};
const notice={eventId:'inv',customerName:'Customer',invoiceNumber:'10010',date:'2026-12-10',amount:100};
function movement(p,kind,amount,day){return {id:kind==='Invoice Refund'?'invoice-out-'+p.id:'in-'+p.id,source_id:p.id,movement_kind:kind,account_id:p.method==='Cash'?'cash':'bank',account_kind:p.method==='Cash'?'Office Cash':'Bank',amount,day,ledger_ok:true};}
function fixture(){
 const payments=[{id:'p1',method:'Cash',amount:'20.00',day:'2026-12-02',posted:true,cleared:true},{id:'p2',method:'Cheque',amount:'30.00',day:'2026-12-03',posted:true,cleared:true,deposit_account_id:'bank'},{id:'p3',method:'Bank Transfer',amount:'10.00',day:'2026-12-04',posted:true,cleared:true}];
 const movements=payments.flatMap(p=>[movement(p,'Customer Collection',p.amount,p.day),movement(p,'Invoice Refund',-Number(p.amount),notice.date)]);
 return {payments,movements,read:()=>reconcileRefundPayments(invoice,notice,payments,movements)};
}
test('credit refund separates outgoing amounts and debt cancellation',()=>{
 const r=fixture().read();assert.equal(r.refundAmount,60);assert.equal(r.debtCancelled,40);assert.equal(r.cashAmount,20);assert.equal(r.bankTransferAmount,10);assert.equal(r.clearedChequeAmount,30);
 assert.equal(reconcileRefundPayments(invoice,notice,[],[]),null);
});
test('direct cash and bank refunds require full matching invoice movement',()=>{
 for(const method of ['Cash','Bank Transfer']){
  const p={id:'inv',method},m=[movement(p,'Invoice Payment',100,invoice.day),movement(p,'Invoice Refund',-100,notice.date)];
  const r=reconcileRefundPayments({...invoice,method},notice,[],m);assert.equal(r.refundAmount,100);assert.equal(r.debtCancelled,0);
  m[1].amount=-99;assert.throws(()=>reconcileRefundPayments({...invoice,method},notice,[],m));
 }
});
test('missing, duplicate, mismatched or reversed refund evidence fails closed',()=>{
 for(const change of [f=>f.movements.pop(),f=>{f.movements.push({...f.movements[0]});},f=>{f.movements[1].account_id='other';},f=>{f.movements[1].ledger_ok=false;},f=>{f.movements[1].amount=-19;},f=>{f.payments[1].cleared=false;},f=>{f.payments[1].deposit_account_id='other';},f=>{f.payments[0].posted=false;},f=>{f.movements[1].day='2026-12-09';}]){
  const f=fixture();change(f);assert.throws(f.read);
 }
});
