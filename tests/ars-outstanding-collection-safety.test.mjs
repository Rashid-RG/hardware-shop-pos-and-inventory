import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {previewOldestFirst,buildOutstandingActions,collectionRunRate}=await tsImport('../src/utils/outstandingActions.ts',import.meta.url);
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const bill={id:'a',customer_id:'c',customer_name:'Customer',invoice_number:'10010',invoice_day:'2026-11-01',due_date:'2026-11-20',outstanding:100,bucket:'1–30'};
const account={id:'c',difference:0,unallocated_payments:0,pending_cheques:0};
test('FIFO preview conserves integer cents for two oldest bills and overpayment',()=>{
 let cases=0;
 for(let x=1;x<=20;x++)for(let y=1;y<=20;y++)for(let amount=1;amount<=45;amount++){
  const rows=[{...bill,id:'b',invoice_day:'2026-11-02',outstanding:y/100},{...bill,outstanding:x/100}];
  const plan=previewOldestFirst(rows,'c',amount/100,[account]);
  assert.equal(Math.round(plan.allocations.reduce((n,a)=>n+a.amount,0)*100)+Math.round(plan.unallocated*100),amount);
  assert.equal(Math.round(plan.allocations[0].amount*100),Math.min(x,amount));
  assert.equal(Math.round(plan.unallocated*100),Math.max(0,amount-x-y));cases++;
 }
 assert.equal(cases,18000);
});
test('pending cheques and disputed balances prevent FIFO even when arithmetic reconciles',()=>{
 for(const a of [{...account,pending_cheques:1},{...account,requires_review:true}])assert.throws(()=>previewOldestFirst([bill],'c',1,[a]),/pending customer cheques|Reconcile/);
 assert.throws(()=>previewOldestFirst([bill,{...bill,id:'zero',outstanding:0,bucket:'Review'}],'c',1,[account]),/Reconcile/);
 const actions=buildOutstandingActions({asOf:'2026-11-30',bills:[bill],accounts:[{...account,pending_cheques:1}],customers:[],incoming:[],outgoing:[]});
 assert.equal(actions.overdueAmount,0);assert.equal(actions.tasks.length,0);
 assert.equal(collectionRunRate('2026-11-30',[bill],[],[{...account,requires_review:true}]).available,0);
});
test('FIFO posting verifies all bills and exact aggregate before writing collections',()=>{
 const s=read('backend/fifoCollections.ts');
 assert.match(s,/for\(const row of rows\)/);
 assert.match(s,/readInvoiceReturnReduction\(c,shopId,customerId,row.id,day\)!==storedCents/);
 assert.match(s,/aggregate!==BigInt\(storedCents\(customer.credit_balance\)\)/);
 assert.ok(s.indexOf('await readInvoiceReturnReduction')<s.indexOf('INSERT INTO customer_credit_payments'));
 assert.match(s,/ROLLBACK/);
});
test('aging and collection UI keep cheque commitments separate from recorded debt',()=>{
 const aging=read('backend/receivableAging.ts'),ui=read('src/components/OutstandingsView.tsx'),planning=read('src/components/OutstandingPlanningPanel.tsx');
 assert.match(aging,/ch.status IN \('Received','Deposited'\)/);
 assert.match(aging,/ch.historical_bill_id=i.id/);
 assert.match(aging,/q.pending_cheques>i.outstanding/);
 assert.match(aging,/reviewIds.has\(c.id\)/);
 assert.match(aging,/if\(disputed.has\(i.customer_id\)\)i.bucket='Review'/);
 assert.match(ui,/!chequeCustomers.has\(r.customer_id\)/);
 assert.match(ui,/needsBillReview\(r\)\?'Review':money\(r.outstanding\)/);
 assert.match(ui,/Pending cheque \(LKR\)/);
 assert.match(planning,/They have not reduced the recorded debt/);
});
