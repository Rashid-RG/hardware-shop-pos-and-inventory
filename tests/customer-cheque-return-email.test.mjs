import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {holdCustomerChequeEmail,holdCustomerCancellationEmail,holdCustomerPartialReturnEmail} from '../backend/services/customerEmailDelivery.mjs';
import {customerChequeStatusEmail,customerSalesReturnEmail,businessEmailLogos} from '../backend/services/businessEmail.mjs';
test('cheque and return jobs require scoped source, current consent and stable identity',async()=>{
 for(const [fn,field,kind,preference] of [[holdCustomerChequeEmail,'eventId','cheque-status','cheque-status'],[holdCustomerCancellationEmail,'invoiceId','invoice-cancellation','sales-return'],[holdCustomerPartialReturnEmail,'returnId','partial-return','sales-return']]){
  const calls=[];let source=true,verified=true,permitted=true;const revision=randomUUID(),ids=new Set();
  const c={async query(sql,args){calls.push({sql,args});if(sql.startsWith('SELECT email,created_at'))return {rows:[{email:'c@example.com',incarnation:'2026-12-10'}]};if(sql.startsWith('SELECT revision,kinds'))return {rows:[{revision,kinds:permitted?[preference]:[]}]};if(sql.startsWith('SELECT 1 FROM ars_customer_email_verification'))return {rowCount:verified?1:0};if(sql.startsWith('INSERT INTO ars_customer_email_outbox')){if(ids.has(args[0]))return {rowCount:0};ids.add(args[0]);return {rowCount:1};}return {rowCount:source?1:0};}};
  const input={shopId:'s',customerId:'c',[field]:'source-1'};
  assert.equal(await fn(c,input),true);assert.equal(await fn(c,input),false);
  const row=calls.find(x=>x.sql.startsWith('INSERT INTO ars_customer_email_outbox'));
  assert.equal(row.args[5],'c@example.com');assert.equal(row.args[6],kind);
  const q=calls.find(x=>x.sql.startsWith('SELECT 1 FROM ')&&!x.sql.includes('ars_customer_email_verification'));
  assert.deepEqual(q.args,['s','c','source-1']);
  if(kind==='cheque-status'){assert.match(q.sql,/q.status='Cleared'/);assert.match(q.sql,/m.amount=p.amount/);}
  if(kind==='partial-return')assert.match(q.sql,/v.source_kind='Reversal'/);
  source=false;assert.equal(await fn(c,{...input,[field]:'source-2'}),false);
  source=true;verified=false;assert.equal(await fn(c,{...input,[field]:'source-2'}),false);
  verified=true;permitted=false;assert.equal(await fn(c,{...input,[field]:'source-2'}),false);
 }
});
test('cheque notices distinguish all six statuses and omit private account details',()=>{
 const base={customerName:'A & B',date:'2026-12-10',amount:25000,reference:'REF',chequeNumber:'private-cheque',bankAccount:'private-account'};
 for(const status of ['Received','Deposited','Cleared','Bounced','Returned','Cancelled']){
  const m=customerChequeStatusEmail({...base,status});assert.match(m.text,/LKR 25,000\.00/);assert.match(m.text,/Please do not reply/);assert.match(m.html,/A &amp; B/);assert.doesNotMatch(m.text,/private-/);
  assert.equal(Object.values(businessEmailLogos).every(u=>m.html.includes(u)),true);
  if(status==='Cleared')assert.match(m.text,/corresponding payment have been recorded/);else assert.match(m.text,/not/);
 }
 assert.throws(()=>customerChequeStatusEmail({...base,status:'Paid'}));
});
test('return notices never claim cash was refunded and validate reductions',()=>{
 const base={customerName:'Customer',invoiceNumber:'10010',date:'2026-12-10',amount:500,receivableReduction:300};
 const partial=customerSalesReturnEmail({...base,kind:'partial-return'});assert.match(partial.text,/Receivable reduction: LKR 300\.00/);
 const full=customerSalesReturnEmail({...base,kind:'invoice-cancellation'});assert.match(full.text,/Original invoice value/);assert.doesNotMatch(full.text,/Receivable reduction/);
 for(const m of [partial,full])assert.match(m.text,/not confirmation that cash has been refunded/);
 assert.throws(()=>customerSalesReturnEmail({...base,kind:'partial-return',receivableReduction:501}));
});
