import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
const {matchesChequeRequest:match,savedChequeId}=await tsImport('../src/utils/chequeRequest.ts',import.meta.url);
const {receivableAging}=await tsImport('../backend/receivableAging.ts',import.meta.url);
const requestId='01db9478-60cd-4be5-b830-bb5541b55668',id='cheque-'+requestId,day='2026-12-30';
const fields={customerId:'c',invoiceId:'i',chequeNumber:'001',issuingBank:'Test',drawerName:'Sample',receivedDate:day,dueDate:day,amount:1000};
const register={path:'/api/customer-cheques',body:{requestId,...fields}};
const original={id:id+'-received',day,own:true,status:'Received'};
const row={shopId:'s',id,...fields,events:[original]};
test('only the exact saved cheque registration can be retired',()=>{
 assert.ok(match(register,row,'s'));
 for(const delta of [{shopId:'b'},{amount:999},{customerId:'b'},{invoiceId:'x'},{historicalBillId:'x'},{events:[]},{events:[original,original]},{events:[{...original,own:false}]}]){
  assert.equal(match(register,{...row,...delta},'s'),false);
 }
 for(const path of ['https://example.invalid/','/api/customer-cheques/../status','/api/other/clear']){
  assert.equal(savedChequeId({path,body:{requestId,nextStatus:'Deposited'}}),null);
 }
});
test('verified event requires the correct account, operator, date and clearance evidence',()=>{
 const req={path:register.path+'/'+id+'/status',body:{requestId,nextStatus:'Deposited',effectiveDate:day,depositAccountId:'bank'}};
 const event={id:'cheque-event-'+requestId,day,own:true,status:'Deposited'};
 const deposited={...row,events:[original,event],depositAccountId:'bank'};
 assert.ok(match(req,deposited,'s'));
 assert.ok(match(register,deposited,'s'));
 assert.equal(match(req,{...deposited,depositAccountId:'other'},'s'),false);
 for(const delta of [{day:'2026-12-29'},{own:false},{status:'Bounced'},{note:'changed'},{id:'another'}]){
   assert.equal(match(req,{...deposited,events:[{...event,...delta}]},'s'),false);
 }
 const clear={path:register.path+'/'+id+'/clear',body:{requestId,effectiveDate:day}};
 const cleared={...row,status:'Cleared',paymentId:'cpay-cheque-'+id,verifiedClearance:true,events:[{...event,status:'Cleared'}]};
 assert.ok(match(clear,cleared,'s'));
 for(const delta of [{paymentId:null},{verifiedClearance:false},{status:'Deposited'}])assert.equal(match(clear,{...cleared,...delta},'s'),false);
});
test('uncovered amount is informational and hidden on unallocated or mismatched accounts',async()=>{
 const read=async(pending_cheques,difference=0,include=true)=>receivableAging({query:async()=>({rows:[{as_of:day,
  invoices:[{customer_id:'c',bucket:'No due date',total:3300,return_reduction:0,paid:0,pending_cheques:1000,outstanding:3300}],
  customers:[{id:'c',difference,pending_cheques,unallocated_payments:0,recorded_balance:3300,invoice_balance:3300,historical_balance:0}]}]})},'s',include);
 const ok=await read(1000);
 assert.equal(ok.invoices[0].uncovered,2300);
 assert.equal(ok.recordedReceivable,3300);
 assert.equal((await read(1200)).invoices[0].uncovered,null);
 assert.equal((await read(1000,1)).invoices[0].uncovered,null);
 assert.equal((await read(1000,0,false)).invoices[0].uncovered,undefined);
});
