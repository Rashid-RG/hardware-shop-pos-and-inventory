import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOutstandingActions,addCalendarDays} from '../src/utils/outstandingActions.ts';
test('action centre excludes unresolved bills, uses local business date and counts only outstanding cheques',()=>{
 const bill={customer_id:'a',customer_name:'A',invoice_number:'1',invoice_day:'2026-11-01',outstanding:100,bucket:'1-30',due_date:'2026-11-29'};
 const result=buildOutstandingActions({asOf:'2026-11-30',bills:[{...bill,id:'1'},{...bill,id:'2',due_date:'2026-11-30'},{...bill,id:'3',due_date:'2026-12-03'},{...bill,id:'4',customer_id:'b'},{...bill,id:'5',due_date:null},{...bill,id:'6',outstanding:0}],accounts:[{id:'a',difference:0,unallocated_payments:0},{id:'b',difference:1,unallocated_payments:0}],customers:[{id:'a',creditLimit:100,creditBalance:100}],incoming:[{id:'c',status:'Received',dueDate:'2026-12-01',amount:100},{id:'d',status:'Cleared',dueDate:'2026-11-30',amount:100}],outgoing:[]});
 assert.equal(result.overdueAmount,100);assert.equal(result.todayAmount,100);assert.deepEqual(result.tasks.map(x=>x.id),['1','2']);assert.equal(result.dueSoon.length,2);assert.equal(result.incomingDue.length,1);assert.equal(result.overLimit.length,1);assert.equal(addCalendarDays('2026-12-31',1),'2027-01-01');
});
