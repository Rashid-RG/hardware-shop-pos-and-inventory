import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
const {matches,status,totals,matchesSnapshot}=await tsImport('../src/utils/receivableRegister.ts',import.meta.url);
const row={id:'19',source:'Sale',customer_id:'c',total:3300,paid:0,return_reduction:0,return_count:0,pending_cheques:0,outstanding:3300,bucket:'Not overdue'};
const paid={...row,id:'18',total:300,paid:300,outstanding:0,bucket:'Settled'};
const mixed={...row,paid:300,return_reduction:500,return_count:1,pending_cheques:800,outstanding:2500};

test('settled invoices remain visible in All without inflating the aging balance',()=>{
 const rows=[{...row,total:39600,outstanding:39600},row,paid];
 assert.equal(rows.filter(i=>matches(i,'Open')).length,2);
 assert.deepEqual(rows.filter(i=>matches(i,'Fully paid')),[paid]);
 assert.deepEqual(totals(rows.filter(i=>matches(i,'All'))),{invoiced:43200,paid:300,returns:0,pending:0,outstanding:42900});
});
test('payment, return and pending filters can match the same partially paid invoice',()=>{
 for(const f of ['Partially paid','Returned','Pending cheque','Open'])assert.ok(matches(mixed,f),f);
 assert.equal(matches(mixed,'Fully paid'),false);
 assert.deepEqual(totals([mixed]),{invoiced:3300,paid:300,returns:500,pending:800,outstanding:2500});
});
test('returns distinguish full settlement by return from a later customer credit',()=>{
 assert.equal(status({...paid,paid:0,return_count:1,return_reduction:300}),'Returned');
 assert.equal(status({...paid,paid:100,return_count:1,return_reduction:200}),'Paid + return');
 assert.equal(status({...paid,return_count:1}),'Fully paid');
 assert.equal(matches({...paid,return_count:1},'Returned'),true);
});
test('review rows stay visible and suppress a definitive filtered balance',()=>{
 const review={...paid,bucket:'Review'};
 assert.equal(status(review),'Review');
 assert.equal(matches(review,'Open'),true);
 assert.equal(matches(review,'Fully paid'),false);
 assert.equal(totals([review]).outstanding,null);
});
test('stale, wrong-shop and mismatched historical activity cannot appear under an invoice',()=>{
 const a={shopId:'store',source:'Sale',customerId:'c',id:'19',pending:800,events:[
  {kind:'Payment',amount:300},{kind:'Sales return',amount:500},{kind:'Cheque',amount:800}]};
 assert.ok(matchesSnapshot(mixed,a,'store'));
 for(const delta of [{shopId:'b'},{source:'Historical'},{id:'18'},{customerId:'d'},{pending:0},{events:a.events.slice(1)}]){
  assert.equal(matchesSnapshot(mixed,{...a,...delta},'store'),false);
 }
});
