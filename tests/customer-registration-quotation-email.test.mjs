import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHeldCustomerEmail} from '../backend/services/customerEmailPreparation.mjs';
import {customerRegistrationConfirmationEmail,customerQuotationEmail} from '../backend/services/businessEmail.mjs';
const shop={id:'s',name:'ARS Distributors'};
const base={id:'job',shop_id:'s',customer_id:'c',incarnation:'2026-12-10',preference_revision:'r',recipient:'c@example.com'};
const quote={id:'q',shop_id:'s',customer_id:'c',customer_name:'A & B',quote_number:'QTN-1001',day:'2026-12-10',valid_until:'2026-12-31',subtotal:'180.00',discount_amount:'10.00',tax:'0.00',total:'170.00',status:'Sent',items:[{lineMathVersion:1,productName:'Hammer',quantity:2,sellingPrice:100,discount:10,discountAmount:0}]};
function fixture(kind,source){
 const j={...base,kind,source_id:kind==='quotation'?'q':'c'};const calls=[];
 const c={async query(sql,args){calls.push({sql,args});return {rows:sql.startsWith('SELECT o.id')?[j]:sql.startsWith('SELECT id,')&&source?[source]:[]};},release(){}};
 return {calls,db:{connect:async()=>c,query:async()=>({rows:[j]})}};
}
test('sent quotation summary reconciles saved lines and does not imply stock reservation or invoice',async()=>{
 const f=fixture('quotation',quote),r=await prepareHeldCustomerEmail({db:f.db,jobId:'job',shop,renderQuotation:async()=>Buffer.from('%PDF-1.4\n%%EOF\n')});
 assert.match(r.message.text,/LKR 170\.00/);assert.match(r.message.text,/not a sales invoice/);assert.match(r.message.html,/A &amp; B/);
 assert.equal(r.message.attachments[0].filename,'Quotation-QTN-1001.pdf');assert.equal(r.deliveryAvailable,false);
 assert.match(f.calls.find(x=>x.sql.startsWith('SELECT id,')).sql,/status='Sent'/);
});
test('draft, different customer, wrong line total and mismatched tax fail closed',async()=>{
 for(const q of [{...quote,status:'Draft'},{...quote,customer_id:'other'},{...quote,subtotal:'179.00'},{...quote,tax:'1.00'}]){
  const f=fixture('quotation',q);await assert.rejects(prepareHeldCustomerEmail({db:f.db,jobId:'job',shop}));assert.equal(f.calls.at(-1).sql,'ROLLBACK');
 }
});
test('registration confirmation is not a login or credit approval, and carries no financial details',async()=>{
 const f=fixture('registration',{id:'c',shop_id:'s',name:'A & B'});
 const r=await prepareHeldCustomerEmail({db:f.db,jobId:'job',shop});
 assert.match(r.message.text,/not an application login or credit approval/);assert.match(r.message.html,/A &amp; B/);assert.equal(r.message.attachments,undefined);
 assert.throws(()=>customerRegistrationConfirmationEmail({customerName:''}));
 assert.throws(()=>customerQuotationEmail({customerName:'C',quoteNumber:'Q',day:'2026-12-10',validUntil:'2026-12-01',total:10}));
});

test('registration snapshot revalidates exact saved customer name and blocks mutation',async()=>{
 const row={id:'c',shop_id:'s',name:'A & B'},f=fixture('registration',row);
 const r=await prepareHeldCustomerEmail({db:f.db,jobId:'job',shop});
 assert.deepEqual(r.transportSnapshot,{customerName:'A & B'});
 assert.equal(await r.validateSource(),true);
 assert.equal(await r.validateSource({customerName:'Other'}),false);
 row.name='Changed';assert.equal(await r.validateSource(),false);
});

test('quotation transport requires PDF and exact current source and attachment fingerprints',async()=>{
 const q={...quote,items:quote.items.map(i=>({...i}))},f=fixture('quotation',q);
 const args={db:f.db,jobId:'job',shop};
 await assert.rejects(prepareHeldCustomerEmail(args),/Approved quotation renderer required/);
 const r=await prepareHeldCustomerEmail({...args,renderQuotation:async()=>Buffer.from('%PDF-1.4\\n%%EOF\\n'.replaceAll('\\n','\n'))});
 assert.equal(r.transportSnapshot.quotation.id,'q');assert.equal(await r.validateSource(),true);
 assert.equal(await r.validateSource({...r.transportSnapshot,attachment:{content:'different'}}),false);
 q.items[0].productName='Changed';assert.equal(await r.validateSource(),false);
});
