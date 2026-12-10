import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readCustomerFifoEmailSource} from '../backend/services/customerFifoEmailSource.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fixture(){
 const j={kind:'fifo-receipt',shop_id:'s',customer_id:'c',source_id:'batch'};
 const expected=[{id:'inv',source:'Sale',amount:60},{id:'hist',source:'Historical',amount:40}];
 const receipts=expected.map((e,n)=>({id:'fifo-'+hash(['s','batch',n]),amount:e.amount,invoiceNumber:n?'H1':'10010',invoiceTotal:n?100:60,previousPayments:n?10:0,balanceAfter:n?50:0}));
 const batch={request_id:'batch',customer_name:'Customer',today:'2026-12-10',input:{customerId:'c',accountId:'bank',method:'Bank Transfer',amount:100,expected},result:{day:'2026-12-10',total:100,balanceAfter:50,receipts}};
 const payments=receipts.map((r,n)=>({id:r.id,amount:r.amount,payment_method:'Bank Transfer',day:batch.result.day,receipt_snapshot:{...r},invoice_id:n?null:'inv',invoice_number:n?null:'10010',invoice_total:n?null:60,status:n?null:'Completed',invoice_method:n?null:'Credit Account',bill_id:n?'hist':null,bill_number:n?'H1':null,original_amount:n?100:null,historical_count:n?1:0,collected:true,posted:true}));
 const c={async query(sql){return {rows:sql.startsWith('SELECT f.request_id')?[batch]:payments};}};
 return {batch,payments,read:()=>readCustomerFifoEmailSource(c,j)};
}
test('FIFO receipt reconciles one sale and one historical bill with saved account balance',async()=>{
 const f=fixture(),r=await f.read();
 assert.equal(r.amount,100);assert.equal(r.saleAmount,60);assert.equal(r.historicalAmount,40);assert.equal(r.billCount,2);assert.equal(r.balanceAfter,50);
});
test('missing or refunded payment, changed allocation, journal or balance fails closed',async()=>{
 for(const change of [f=>f.payments.pop(),f=>{f.payments[0].collected=false;},f=>{f.payments[0].posted=false;},f=>{f.payments[1].bill_id='other';},f=>{f.batch.result.receipts[1].amount=39;},f=>{f.batch.result.balanceAfter=49;},f=>{f.payments[0].receipt_snapshot.previousPayments=1;}]){
  const f=fixture();change(f);await assert.rejects(f.read());
 }
});
