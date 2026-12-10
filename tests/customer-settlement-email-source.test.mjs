import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readCustomerSettlementEmailSource} from '../backend/services/customerSettlementEmailSource.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fixture(kind='payment'){
 const source=kind==='payment'?'pay-1':'batch-1',sourceId=hash(['ARS settled collection v1','s',kind,source]);
 const j={kind:'settled-account',shop_id:'s',customer_id:'c',source_id:sourceId,incarnation:'2026-12-01',recipient:'c@example.com'};
 const row={source_id:sourceId,source_kind:kind,collection_id:source,previous_balance:'100.00',collected_amount:'100.00',day:'2026-12-10',name:'Customer',credit_balance:'0.00'};
 const ids=kind==='payment'?[source]:[0,1].map(i=>'fifo-'+hash(['s',source,i]));
 const amounts=kind==='payment'?[100]:[60,40];
 const receipts=ids.map((id,i)=>({id,amount:amounts[i],invoiceNumber:'INV-'+i,invoiceTotal:amounts[i],previousPayments:0,balanceAfter:0}));
 const payments=receipts.map((r,i)=>({id:r.id,amount:r.amount,payment_method:'Cash',day:row.day,receipt_snapshot:{...r},allocated:true,collected:true,posted:true,cleared:true,invoice_id:'bill-'+i,invoice_number:r.invoiceNumber,invoice_total:r.invoiceTotal,status:'Completed',invoice_method:'Credit Account',historical_count:0}));
 const batch={request_id:source,customer_name:row.name,today:row.day,input:{customerId:'c',accountId:'cash',method:'Cash',amount:100,expected:receipts.map((r,i)=>({id:'bill-'+i,source:'Sale',amount:r.amount}))},result:{day:row.day,total:100,balanceAfter:0,receipts}};
 const aging={asOf:row.day,customers:[],invoices:[]};
 const c={async query(sql){return {rows:sql.startsWith('SELECT e.source_id')?[row]:sql.startsWith('SELECT f.request_id')?[batch]:payments};}};
 return {j,row,payments,batch,aging,read:()=>readCustomerSettlementEmailSource(c,j,async()=>aging)};
}
test('single and FIFO settlements require exact positive-to-zero evidence and matching payments',async()=>{
 for(const kind of ['payment','fifo']){
  const f=fixture(kind);assert.deepEqual(await f.read(),{eventId:f.j.source_id,customerName:'Customer',day:f.row.day,collectedAmount:100});
 }
});
test('unposted, refunded, unallocated or reopened account is not eligible',async()=>{
 for(const change of [f=>{f.payments[0].posted=false;},f=>{f.payments[0].collected=false;},f=>{f.payments[0].allocated=false;},f=>{f.payments[0].cleared=false;},f=>{f.payments[0].receipt_snapshot.balanceAfter=1;},f=>{f.row.credit_balance='1';},f=>{f.aging.customers.push({id:'c'});},f=>{f.aging.asOf='2026-12-11';},f=>{f.row.previous_balance='99';}]){
  const f=fixture();change(f);await assert.rejects(f.read());
 }
});
test('FIFO missing or altered allocation cannot qualify for settlement',async()=>{
 for(const change of [f=>{f.payments.pop();},f=>{f.batch.result.receipts[0].amount=50;},f=>{f.batch.result.receipts[0].id='other';}]){
  const f=fixture('fifo');change(f);await assert.rejects(f.read());
 }
});

test('FIFO settlement also rejects corrupted allocation, account movement or journal evidence',async()=>{
 for(const change of [f=>{f.batch.input.expected[0].id='other';},f=>{f.batch.result.receipts[0].previousPayments=1;},f=>{f.payments[0].invoice_total=61;},f=>{f.payments[0].posted=false;},f=>{f.payments[0].collected=false;},f=>{f.batch.result.balanceAfter=1;},f=>{f.batch.input.expected[0].amount=59;}]){
  const f=fixture('fifo');change(f);await assert.rejects(f.read());
 }
});
