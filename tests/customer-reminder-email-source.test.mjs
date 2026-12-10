import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareHeldCustomerEmail} from '../backend/services/customerEmailPreparation.mjs';
import {customerEmailQueueSource} from '../backend/services/customerEmailQueueSource.mjs';
const shop={id:'s',name:'ARS Distributors'},job={id:'reminder:test',shop_id:'s',customer_id:'c',incarnation:'2026-12-01',preference_revision:'revision',recipient:'c@example.com',kind:'overdue-reminder',source_id:'2026-12-10'};
function fixture(){
 const pref={name:'Customer',kinds:['overdue-reminder'],overdue_days:7};
 const aging={asOf:job.source_id,customers:[{id:'c',recorded_balance:100,invoice_balance:100,historical_balance:0,difference:0,unallocated_payments:0,pending_cheques:0,requires_review:false}],invoices:[{id:'bill',source:'Sale',customer_id:'c',due_date:'2026-12-09',total:100,paid:0,return_reduction:0,outstanding:100,pending_cheques:0,bucket:'1–30',return_requires_review:false}]};
 const history=[],calls=[];const c={async query(sql,args){calls.push({sql,args});return {rows:sql.startsWith('SELECT o.id')?[job]:sql.startsWith('SELECT c.name')?[pref]:sql.startsWith('SELECT customer_id AS')?history:[]};},release(){}};
 return {aging,pref,history,calls,args:{db:{connect:async()=>c,query:async()=>({rows:[job]})},jobId:job.id,shop,readAging:async(client,shopId)=>{assert.equal(client,c);assert.equal(shopId,'s');return aging;}}};
}
test('reminder preparation reuses current aging and checks exact financial snapshot before admission',async()=>{
 const f=fixture(),p=await prepareHeldCustomerEmail(f.args);
 assert.deepEqual(p.transportSnapshot,{customerName:'Customer',kind:'overdue-reminder',day:job.source_id,accountBalance:100,reminderAmount:100,billCount:1});
 assert.equal(await p.validateSource(),true);assert.equal(await p.validateSource({...p.transportSnapshot,reminderAmount:200}),false);
 f.aging.customers[0].recorded_balance=50;f.aging.customers[0].invoice_balance=50;f.aging.invoices[0].paid=50;f.aging.invoices[0].outstanding=50;
 assert.equal(await p.validateSource(),false);
 const fresh=await prepareHeldCustomerEmail(f.args);assert.equal(fresh.transportSnapshot.reminderAmount,50);
 f.aging.customers[0].pending_cheques=50;assert.equal(await fresh.validateSource(),false);
});
test('settled, stale, cooldown and withdrawn preferences prevent preparation or revalidation',async()=>{
 for(const change of [f=>{f.aging.asOf='2026-12-11';},f=>{f.aging.customers=[];},f=>{f.history.push({customerId:'c',kind:'overdue-reminder',day:'2026-12-09'});},f=>{f.pref.kinds=[];}]){
  const f=fixture(),p=await prepareHeldCustomerEmail(f.args);change(f);assert.equal(await p.validateSource(),false);await assert.rejects(prepareHeldCustomerEmail(f.args));
 }
});
test('queue projection keeps reminder identity customer and date scoped',()=>{
 assert.match(customerEmailQueueSource,/UNION ALL/);assert.match(customerEmailQueueSource,/jsonb_build_array\(shop_id,customer_id,day::text\)/);
});
