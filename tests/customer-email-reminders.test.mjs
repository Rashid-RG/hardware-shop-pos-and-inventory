import test from 'node:test';
import assert from 'node:assert/strict';
import {planCustomerReminders,prepareHeldCustomerReminders} from '../backend/services/customerEmailReminders.mjs';
import {customerOutstandingReminderEmail} from '../backend/services/businessEmail.mjs';
const p={customerId:'c',enabled:true,verified:true,kinds:['upcoming-reminder','due-reminder','overdue-reminder'],overdueDays:7};
const bill=(id,due_date,outstanding)=>({id,customer_id:'c',source:'Sale',due_date,total:outstanding+10,paid:10,return_reduction:0,outstanding,pending_cheques:0,bucket:'Not overdue',return_requires_review:false});
const aging={asOf:'2026-12-10',customers:[{id:'c',recorded_balance:125000,invoice_balance:125000,historical_balance:0,difference:0,unallocated_payments:0,pending_cheques:0,requires_review:false}],invoices:[bill('a','2026-12-07',50000),bill('b','2026-12-10',25000),bill('c','2026-12-13',30000),bill('d',null,20000)]};
test('one reminder per day, precise amount and three-day upcoming window',()=>{
 const result=planCustomerReminders(aging,[p]);assert.deepEqual(result,[{customerId:'c',kind:'overdue-reminder',day:aging.asOf,accountBalance:125000,reminderAmount:50000,billCount:1}]);
 assert.equal(planCustomerReminders(aging,[{...p,kinds:['due-reminder']}])[0].reminderAmount,25000);
 assert.equal(planCustomerReminders(aging,[{...p,kinds:['upcoming-reminder']}])[0].reminderAmount,30000);
 assert.deepEqual(planCustomerReminders({...aging,asOf:'2026-12-09'},[{...p,kinds:['upcoming-reminder']}]),[]);
});
test('cooldown is configurable and history suppresses duplicate same-day jobs',()=>{
 const only={...p,kinds:['overdue-reminder']};
 for(const n of [3,7,14,30]){
  const history=[{customerId:'c',kind:'overdue-reminder',day:'2026-12-07'}];
  assert.equal(planCustomerReminders(aging,[{...only,overdueDays:n}],history).length,n===3?1:0);
 }
 assert.deepEqual(planCustomerReminders(aging,[p],[{customerId:'c',kind:'due-reminder',day:aging.asOf}]),[]);
});
test('unreconciled, settled, missing date, pending cheque or unauthorized accounts fail closed',()=>{
 for(const patch of [{requires_review:true},{difference:1},{unallocated_payments:1},{pending_cheques:100},{recorded_balance:0},{invoice_balance:124999}])assert.deepEqual(planCustomerReminders({...aging,customers:[{...aging.customers[0],...patch}]},[p]),[]);
 for(const patch of [{verified:false},{enabled:false},{kinds:[]}])assert.deepEqual(planCustomerReminders(aging,[{...p,...patch}]),[]);
 for(const patch of [{bucket:'Review'},{pending_cheques:10},{return_requires_review:true},{paid:11}])assert.deepEqual(planCustomerReminders({...aging,invoices:[{...aging.invoices[0],...patch},...aging.invoices.slice(1)]},[p]),[]);
 assert.deepEqual(planCustomerReminders({...aging,invoices:aging.invoices.map(i=>({...i,due_date:null}))},[p]),[]);
});
test('reminder text distinguishes relevant amount from total account outstanding',()=>{
 const m=customerOutstandingReminderEmail({...planCustomerReminders(aging,[p])[0],customerName:'A & B'});
 assert.match(m.html,/A &amp; B/);assert.match(m.text,/Overdue amount: LKR 50,000\.00/);assert.match(m.text,/Total account outstanding: LKR 125,000\.00/);assert.match(m.text,/Please do not reply/);
 assert.throws(()=>customerOutstandingReminderEmail({...planCustomerReminders(aging,[p])[0],customerName:'A',reminderAmount:125001}));
});
test('held rehearsal cancels stale or withdrawn jobs and inserts only current verified eligible references',async()=>{
 const calls=[];const binding={customer_id:'c',incarnation:'2026-12-01',revision:'r',email:'customer@example.com',kinds:p.kinds,overdue_days:7};
 const c={async query(sql,args=[]){calls.push({sql,args});if(sql.includes('JOIN ars_customer_email_verification'))return {rows:[binding]};
 if(sql.startsWith('SELECT customer_id AS'))return {rows:[]};
 if(sql.startsWith('SELECT customer_id,kind'))return {rows:[{customer_id:'old',kind:'overdue-reminder',day:'2026-12-09',preference_revision:'old',recipient:'old@example.com'}]};
 return {rows:[],rowCount:1};},release(){}};
 const result=await prepareHeldCustomerReminders({connect:async()=>c},'shop',async()=>aging);
 assert.equal(result.inserted,1);assert.equal(result.deliveryAvailable,false);
 const insert=calls.find(x=>x.sql.includes('INSERT INTO ars_customer_email_reminders'));
 assert.deepEqual(insert.args,['shop','c','2026-12-01','r','customer@example.com',aging.asOf,'overdue-reminder']);
 assert.ok(calls.some(x=>x.sql.includes("SET state='cancelled'")));
 assert.equal(calls.at(-1).sql,'COMMIT');
});

test('duplicate aging bill identities cannot create an apparently reconciled reminder',()=>{
 const duplicate={...aging,invoices:[...aging.invoices,{...aging.invoices[0]}],customers:[{...aging.customers[0],recorded_balance:175000,invoice_balance:175000}]};
 assert.deepEqual(planCustomerReminders(duplicate,[p]),[]);
});

test('reminders require unique account and consent rows and separately reconciled debt categories',()=>{
 const split={...aging,customers:[{...aging.customers[0],invoice_balance:95000,historical_balance:30000}],invoices:aging.invoices.map(i=>i.id==='c'?{...i,source:'Historical'}:i)};
 assert.equal(planCustomerReminders(split,[p])[0].reminderAmount,50000);
 assert.deepEqual(planCustomerReminders({...split,customers:aging.customers},[p]),[]);
 assert.deepEqual(planCustomerReminders({...split,customers:[...split.customers,...split.customers]},[p]),[]);
 assert.deepEqual(planCustomerReminders(split,[p,{...p}]),[]);
});
