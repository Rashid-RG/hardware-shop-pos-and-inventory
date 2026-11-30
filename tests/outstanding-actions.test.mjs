import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOutstandingActions,addCalendarDays,previewOldestFirst,dueDateForecast,customerPaymentBehaviour,collectionRunRate} from '../src/utils/outstandingActions.ts';
test('action centre excludes unresolved bills, uses local business date and counts only outstanding cheques',()=>{
 const bill={customer_id:'a',customer_name:'A',invoice_number:'1',invoice_day:'2026-11-01',outstanding:100,bucket:'1-30',due_date:'2026-11-29'};
 const result=buildOutstandingActions({asOf:'2026-11-30',bills:[{...bill,id:'1'},{...bill,id:'2',due_date:'2026-11-30'},{...bill,id:'3',due_date:'2026-12-03'},{...bill,id:'4',customer_id:'b'},{...bill,id:'5',due_date:null},{...bill,id:'6',outstanding:0}],accounts:[{id:'a',difference:0,unallocated_payments:0},{id:'b',difference:1,unallocated_payments:0}],customers:[{id:'a',creditLimit:100,creditBalance:100}],incoming:[{id:'c',status:'Received',dueDate:'2026-12-01',amount:100},{id:'d',status:'Cleared',dueDate:'2026-11-30',amount:100}],outgoing:[]});
 assert.equal(result.overdueAmount,100);assert.equal(result.todayAmount,100);assert.deepEqual(result.tasks.map(x=>x.id),['1','2']);assert.equal(result.dueSoon.length,2);assert.equal(result.incomingDue.length,1);assert.equal(result.overLimit.length,1);assert.equal(addCalendarDays('2026-12-31',1),'2027-01-01');
});

test('oldest-first preview uses exact cents and never allocates disputed debt',()=>{
 const b={customer_id:'a',customer_name:'A',invoice_number:'1',invoice_day:'2026-11-01',outstanding:100.10,bucket:'1-30',due_date:'2026-11-29'};
 const rows=[{...b,id:'new',invoice_day:'2026-11-02',due_date:'2026-12-03'},{...b,id:'old'}];
 const accounts=[{id:'a',difference:0,unallocated_payments:0}];
 const result=previewOldestFirst(rows,'a',150.15,accounts);
 assert.deepEqual(result.allocations.map(x=>[x.bill.id,x.amount,x.balanceAfter]),[['old',100.1,0],['new',50.05,50.05]]);
 assert.equal(previewOldestFirst(rows,'a',300,accounts).unallocated,99.8);
 assert.throws(()=>previewOldestFirst(rows,'a',1.001,accounts));
 assert.throws(()=>previewOldestFirst(rows,'a',1,[{id:'a',difference:1,unallocated_payments:0}]));
 assert.deepEqual(dueDateForecast('2026-11-30',rows,accounts),{overdue:100.1,next7:100.1,days8to30:0,later:0,unknown:0});
});

test('payment behaviour uses observed 90-day collections and distinguishes unknown due dates',()=>{
 const bill={id:'x',customer_id:'a',customer_name:'A',invoice_number:'1',invoice_day:'2026-01-01',outstanding:10.25,bucket:'1-30',due_date:'2026-11-29'};
 const result=customerPaymentBehaviour('2026-11-30',[bill,{...bill,id:'y',due_date:null,outstanding:20}],[{customerId:'a',amount:20,date:'2026-11-28'},{customerId:'a',amount:200,date:'2026-08-01'},{customerId:'b',amount:500,date:'2026-11-29'}],[{id:'a',difference:0,unallocated_payments:0}]);
 assert.deepEqual(result[0],{customerId:'a',needsReview:false,openAmount:30.25,overdueAmount:10.25,undatedAmount:20,overdueCount:1,payments90:1,collected90:20,lastPayment:'2026-11-28'});
});

test('collection run rate requires history and caps scenarios by reconciled current debt',()=>{
 const bill={id:'b',customer_id:'a',customer_name:'A',invoice_number:'1',invoice_day:'2026-08-01',outstanding:300,bucket:'1-30',due_date:'2026-11-10'};
 const accounts=[{id:'a',difference:0,unallocated_payments:0}];
 const payments=[{customerId:'a',date:'2026-09-10',amount:100},{customerId:'a',date:'2026-10-10',amount:200},{customerId:'a',date:'2026-11-10',amount:500},{customerId:'a',date:'2026-11-30',amount:900}];
 const x=collectionRunRate('2026-11-30',[bill],payments,accounts);
 assert.equal(x.sufficient,true);assert.deepEqual(x.periods,[100,200,500]);assert.deepEqual(x.thirty,{low:100,base:200,high:300});
 assert.equal(collectionRunRate('2026-11-30',[bill],payments.slice(0,2),accounts).thirty,null);
});
