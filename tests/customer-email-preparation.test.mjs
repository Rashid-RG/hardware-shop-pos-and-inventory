import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHeldCustomerEmail} from '../backend/services/customerEmailPreparation.mjs';
const shop={id:'shop-1',name:'ARS Distributors'};
const job={id:'job-1',shop_id:shop.id,customer_id:'c-1',incarnation:'2026-12-10',preference_revision:'r-1',recipient:'customer@example.com',kind:'invoice',source_id:'tx-1'};
const invoice={id:'tx-1',shop_id:shop.id,customer_id:'c-1',invoice_number:'10010',customer_name:'A & B',date:'2026-12-10T01:00:00Z',status:'Completed',subtotal:'100.00',tax:'0.00',discount_amount:'0.00',total:'100.00',payment_method:'Cash',sales_rep_name:'Rep',wholesale_meta:{lineMathVersion:1}};
const item={product_id:'p-1',product_name:'Hammer',quantity:1,selling_price:100,discount:0,discount_amount:0};
const receipt={id:'pay-1',shop_id:shop.id,customer_id:'c-1',customer_name:'A & B',day:'2026-12-10',amount:'40.00',payment_method:'Cash',invoice_id:'tx-1',receipt_snapshot:{invoiceNumber:'10010',invoiceTotal:100,previousPayments:0,balanceAfter:60}};
const pdf=Buffer.from('%PDF-1.4\n%%EOF\n'); // fixture only; actual renderer acceptance is separate.
function fixture({held=job,sale=invoice,payment=receipt,changed=false}={}){
 let savedSale=sale,savedPayment=payment,savedItem=item,evidence=true;
 const calls=[];
 const c={async query(sql,args){calls.push({sql,args});if(sql.startsWith('SELECT o.id'))return {rows:held?[held]:[]};if(sql.startsWith('SELECT t.*'))return {rows:savedSale?[savedSale]:[]};if(sql.startsWith('SELECT i.*'))return {rows:[savedItem]};if(sql.startsWith('SELECT p.id'))return {rows:savedPayment?[savedPayment]:[]};if(sql.startsWith('SELECT 1 FROM'))return {rows:evidence?[{}]:[]};return {rows:[]};},release(){}};
 const db={connect:async()=>c,query:async(sql,args)=>{calls.push({sql,args});return {rows:changed?[]:held?[held]:[]};}};
 return {db,calls,changeSale:v=>{savedSale=v;},changeItem:v=>{savedItem=v;},changePayment:v=>{savedPayment=v;},reverse:()=>{evidence=false;}};
}
test('invoice preparation reads scoped committed records and attaches an original PDF only to the verified recipient',async()=>{
 const f=fixture();const result=await prepareHeldCustomerEmail({db:f.db,jobId:job.id,shop,renderInvoice:async(tx,profile)=>{assert.equal(tx.shopId,shop.id);assert.equal(tx.customerId,'c-1');assert.equal(tx.salesRepName,'Rep');assert.equal(tx.items[0].productName,'Hammer');assert.equal(profile.id,shop.id);return pdf;}});
 assert.match(result.message.subject,/Original Copy/);
 assert.equal(result.recipient,job.recipient);assert.equal(result.deliveryAvailable,false);
 assert.equal(result.message.attachments[0].filename,'Invoice-10010.pdf');assert.equal(result.message.attachments[0].content,pdf);
 assert.match(result.message.text,/Please do not reply/);
 assert.deepEqual(f.calls.find(x=>x.sql.startsWith('SELECT t.*')).args,[shop.id,'c-1','tx-1']);
 assert.equal(f.calls.some(x=>/^(UPDATE|INSERT|DELETE)/.test(x.sql)),false);
});
test('withdrawn or changed consent and cross-customer invoice cannot prepare a message',async()=>{
 for(const settings of [{held:null},{held:{...job,shop_id:'other'}},{changed:true}]){
  const f=fixture(settings);assert.equal(await prepareHeldCustomerEmail({db:f.db,jobId:job.id,shop,renderInvoice:async()=>pdf}),null);
 }
 for(const sale of [{...invoice,customer_id:'other'},{...invoice,status:'Refunded'},{...invoice,total:'99.00'}]){
  const f=fixture({sale});await assert.rejects(prepareHeldCustomerEmail({db:f.db,jobId:job.id,shop,renderInvoice:async()=>pdf}));
  assert.equal(f.calls.at(-1).sql,'ROLLBACK');
 }
});
test('invalid PDF bytes are rejected',async()=>{
 const f=fixture();await assert.rejects(prepareHeldCustomerEmail({db:f.db,jobId:job.id,shop,renderInvoice:async()=>Buffer.from('not a pdf')}),/Invalid invoice PDF/);
});
test('receipt uses saved payment balance and excludes refunded or historical payment paths',async()=>{
 const held={...job,kind:'payment-receipt',source_id:'pay-1'},f=fixture({held});
 const m=await prepareHeldCustomerEmail({db:f.db,jobId:job.id,shop});
 assert.match(m.message.text,/Remaining invoice balance at payment: LKR 60.00/);
 assert.equal(m.message.attachments,undefined);
 const sql=f.calls.find(x=>x.sql.startsWith('SELECT p.id')).sql;
 assert.match(sql,/Invoice Refund/);assert.match(sql,/q.status='Cleared'/);assert.match(sql,/ars_historical_receivable_payments/);
 const bad=fixture({held,payment:{...receipt,receipt_snapshot:{...receipt.receipt_snapshot,balanceAfter:61}}});
 await assert.rejects(prepareHeldCustomerEmail({db:bad.db,jobId:job.id,shop}),/reconciliation/);
});

test('prepared invoice source must still match its complete saved snapshot, line totals and journal',async()=>{
 const f=fixture(),p=await prepareHeldCustomerEmail({db:f.db,jobId:job.id,shop,renderInvoice:async()=>pdf});
 assert.equal(await p.validateSource(),true);
 f.changeItem({...item,product_name:'Changed description'});assert.equal(await p.validateSource(),false);
 f.changeItem(item);f.changeSale({...invoice,status:'Refunded'});assert.equal(await p.validateSource(),false);
 f.changeSale(invoice);f.reverse();assert.equal(await p.validateSource(),false);
 const g=fixture(),q=await prepareHeldCustomerEmail({db:g.db,jobId:job.id,shop,renderInvoice:async()=>pdf});
 assert.equal(await q.validateSource({...q.transportSnapshot,attachment:{content:'replacement'}}),false);
 q.transportSnapshot.attachment.content='tampered';assert.equal(await q.validateSource(),false);
});
test('legacy math, wrong line subtotal or missing collection evidence cannot authorize sending',async()=>{
 const legacy=fixture({sale:{...invoice,wholesale_meta:null}}),legacyPreview=await prepareHeldCustomerEmail({db:legacy.db,jobId:job.id,shop,renderInvoice:async()=>pdf});
 assert.equal(await legacyPreview.validateSource(),false);
 const invalid=fixture({sale:{...invoice,subtotal:'99.00',total:'99.00'}});
 await assert.rejects(prepareHeldCustomerEmail({db:invalid.db,jobId:job.id,shop,renderInvoice:async()=>{assert.fail('Invalid modern invoice must not render');}}),/reconciliation/);
 const f=fixture({held:{...job,kind:'payment-receipt',source_id:'pay-1'}});
 const p=await prepareHeldCustomerEmail({db:f.db,jobId:job.id,shop});
 assert.equal(await p.validateSource(),true);
 f.changePayment({...receipt,receipt_snapshot:{...receipt.receipt_snapshot,balanceAfter:61}});assert.equal(await p.validateSource(),false);
 f.changePayment(receipt);f.reverse();assert.equal(await p.validateSource(),false);
});

test('only TEST can revalidate a reconciled unposted invoice before accounting activation',async()=>{
 const f=fixture();
 f.reverse();
 const c=await f.db.connect(),original=c.query.bind(c);
 let eligible=true,checks=0;
 c.query=async(sql,args)=>{
  if(!sql.startsWith('SELECT TRUE AS eligible'))return original(sql,args);
  checks++;
  assert.deepEqual(args,[shop.id,job.source_id,job.customer_id,job.incarnation]);
  return {rows:eligible?[{eligible:true}]:[]};
 };
 const opts={db:f.db,jobId:job.id,shop,renderInvoice:async()=>pdf};
 for(const flag of [undefined,false,'true']){
  const prepared=await prepareHeldCustomerEmail({...opts,allowUnpostedTestInvoice:flag});
  assert.equal(await prepared.validateSource(),false);
 }
 assert.equal(checks,0);
 const prepared=await prepareHeldCustomerEmail({...opts,allowUnpostedTestInvoice:true});
 assert.equal(await prepared.validateSource(),true);
 eligible=false;
 assert.equal(await prepared.validateSource(),false);
 assert.equal(checks,2);
 eligible=true;
 f.changeItem({...item,selling_price:99});
 assert.equal(await prepared.validateSource(),false);
});
