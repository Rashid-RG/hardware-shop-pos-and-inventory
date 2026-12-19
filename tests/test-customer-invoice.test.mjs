import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {queueTestInvoiceAtSale,requestTestInvoice} from '../backend/services/testCustomerInvoice.mjs';
import {runCustomerEmailWorker} from '../backend/services/customerEmailWorker.mjs';
import {renderCustomerFinancialNotification} from '../cloud/mail-relay/customer-financial-delivery.mjs';
const request={shopId:'shop',customerId:'buyer',invoiceId:'tx1',to:'customer@example.com'};
const sale={...request,id:request.invoiceId};
function fixture({verified=true,consent=true,completed=true,broken=false}={}){
 const revision=randomUUID(),calls=[],jobs=new Set();
 const c={release(){},async query(sql,args){
  calls.push(sql);
  if(/^(BEGIN|ROLLBACK|COMMIT|SAVEPOINT|RELEASE)/.test(sql))return {};
  if(sql.startsWith('SELECT 1 FROM customers c'))return {rowCount:Number(completed&&args.join('|')===Object.values(request).join('|'))};
  if(sql.startsWith('SELECT email,created_at'))return {rows:[{email:request.to,incarnation:'2026-01-01'}]};
  if(sql.startsWith('SELECT revision,kinds'))return {rows:consent?[{revision,kinds:['invoice']}]:[]};
  if(sql.startsWith('SELECT 1 FROM ars_customer_email_verification'))return {rowCount:Number(verified)};
  if(sql.startsWith('SELECT 1 FROM sales_transactions'))return {rowCount:Number(completed)};
  if(sql.startsWith('INSERT INTO ars_customer_email_outbox')){
   if(broken)throw Error('offline');
   assert.equal(args[5],request.to);assert.equal(args[6],'invoice');assert.equal(args[7],request.invoiceId);
   if(jobs.has(args[0]))return {rowCount:0};
   jobs.add(args[0]);return {rowCount:1};
  }
  if(sql.startsWith('SELECT a.state'))return {rows:jobs.size?[{attempt:c.attempt}]:[]};
  throw Error(sql);
 }};
 return {c,db:{connect:async()=>c},jobs,calls};
}
test('automatic and manual customer invoices share one durable identity in either order',async()=>{
 for(const autoFirst of [true,false]){
  const {c,db,jobs}=fixture();
  if(autoFirst)assert.equal(await queueTestInvoiceAtSale(c,sale),true);
  assert.equal(await requestTestInvoice(db,request),autoFirst?'pending':'queued');
  assert.equal(await queueTestInvoiceAtSale(c,sale),false);
  for(const attempt of ['submitting','uncertain','accepted']){
   c.attempt=attempt;
   assert.equal(await requestTestInvoice(db,request),attempt==='accepted'?'accepted':'review');
  }
  assert.equal(jobs.size,1);
 }
});
test('unverified, withdrawn, incomplete and walk-in sales do not queue',async()=>{
 for(const setting of [{verified:false},{consent:false},{completed:false}]){
  const {c,db,jobs}=fixture(setting);
  assert.equal(await queueTestInvoiceAtSale(c,sale),false);
  assert.equal(await requestTestInvoice(db,request),'ineligible');
  assert.equal(jobs.size,0);
 }
 assert.equal(await queueTestInvoiceAtSale(null,{...sale,customerId:'cust-walkin'}),false);
});
test('manual address override, unrelated customer or shop cannot enqueue',async()=>{
 for(const change of [{to:'other@example.com'},{customerId:'other'},{shopId:'other'},{customerId:'cust-walkin'}]){
  const {db,jobs}=fixture();
  assert.equal(await requestTestInvoice(db,{...request,...change}),'ineligible');
  assert.equal(jobs.size,0);
 }
});
test('notification failure rolls back only its savepoint',async()=>{
 const {c,calls}=fixture({broken:true});
 assert.equal(await queueTestInvoiceAtSale(c,sale),false);
 assert.deepEqual(calls.slice(-2),['ROLLBACK TO SAVEPOINT customer_invoice_mail','RELEASE SAVEPOINT customer_invoice_mail']);
 assert.ok(!calls.includes('ROLLBACK'));
});
test('invoice-only staging excludes every other kind before preparation',async()=>{
 const fail=()=>assert.fail('unexpected delivery operation');
 const db={query:async sql=>{assert.match(sql,/AND o.kind='invoice' AND o.shop_id/);return {rows:[{shopId:'shop',kind:'payment-receipt',incarnation:'now'}]};}};
 assert.equal(await runCustomerEmailWorker({db,shop:{id:'shop'},invoiceOnly:true,allowed:()=>true,guard:{reserve:fail,authorizeConsent:fail},prepare:fail,inspect:fail,submit:fail}),'paused');
});
test('relay labels the customer PDF original and rejects a recipient override',()=>{
 const body={binding:{shopId:'shop',customerId:'buyer',preferenceRevision:randomUUID(),addressProof:'a'.repeat(64)},shopName:'Test',sourceId:'tx1',snapshot:{invoice:{id:'tx1',invoiceNumber:'INV-1',total:50,paymentMethod:'Cash',date:'2026-01-01',customerName:'Buyer'},attachment:{content:Buffer.from('%PDF-1.4\n%%EOF').toString('base64')}}};
 const result=renderCustomerFinancialNotification('customer-invoice',body);
 assert.match(result.subject,/Original Copy/);assert.equal(result.attachment.name,'Invoice-INV-1.pdf');
 assert.throws(()=>renderCustomerFinancialNotification('customer-invoice',{...body,to:request.to}));
});
