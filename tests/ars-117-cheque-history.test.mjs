import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const {customerChequeRows,chequeCoverage,receiptCheque}=await tsImport('../src/utils/customerChequeCoverage.ts',import.meta.url);
const {receiptNumber}=await tsImport('../src/utils/receiptReference.ts',import.meta.url);
const {ChequeSummary}=await tsImport('../src/components/CustomerCheques.tsx',import.meta.url);
const q={shopId:'demo',customerId:'shop',invoiceId:'sale',id:'a',amount:1000,status:'Deposited',chequeNumber:'00123',issuingBank:'Sample Bank',receivedDate:'2026-11-01',dueDate:'2026-11-02'};
const all=[q,{...q,id:'b',invoiceId:'other',amount:100.55,status:'Received'},...['Cancelled','Cleared','Bounced','Returned'].map(status=>({...q,id:status,status}))];
test('only received and deposited cheques cover debt, and coverage is scoped by invoice',()=>{
 const result=chequeCoverage(all,3300.55);
 assert.equal(result.total,1100.55);
 assert.equal(result.uncovered,2200);
 assert.equal(chequeCoverage(all,3300,'sale').uncovered,2300);
 assert.equal(chequeCoverage(all,900,'sale').excess,100);
 assert.equal(chequeCoverage(all,50,'unknown').total,0);
});
test('foreign shops, duplicate ids and unusable records cannot become coverage',()=>{
 assert.deepEqual(customerChequeRows([q,{...q,customerId:'another'}],'demo','shop'),[q]);
 for(const other of [q,{...q,id:'b',amount:'10'},{...q,id:'b',dueDate:'2026-02-30'},{...q,id:'b',shopId:'other'},{...q,id:'b',paymentId:'p'}]){
   assert.throws(()=>customerChequeRows([q,other],'demo','shop'));
 }
});
test('cheque detail requires a unique matching cleared record',()=>{
 const p={id:'payment',shopId:q.shopId,customerId:q.customerId,invoiceId:q.invoiceId,amount:q.amount,paymentMethod:'Cheque',date:'2026-11-05'};
 const valid={...q,status:'Cleared',paymentId:p.id,clearanceReviewRequired:false};
 assert.equal(receiptCheque(p,[valid]).number,'00123');
 for(const changes of [{shopId:'other'},{customerId:'other'},{invoiceId:'other'},{amount:500},{status:'Deposited'},{clearanceReviewRequired:true}])assert.equal(receiptCheque(p,[{...valid,...changes}]),undefined);
 assert.equal(receiptCheque(p,[valid,valid]),undefined);
});
test('overview shows due date, issuer, bounce warning and suppresses stale estimates',()=>{
 const data={rows:[q,{...q,id:'c',status:'Bounced',bounceReason:'Bank returned unpaid'}],account:{recorded_balance:3300,requires_review:false,pending_cheques:1000}};
 const html=debt=>renderToStaticMarkup(createElement(ChequeSummary,{data,debt,transactions:[]}));
 for(const value of ['#00123','Sample Bank','Deposited','Due 2026-11-02','Bank returned unpaid','2,300.00'])assert.ok(html(3300).includes(value));
 assert.match(html(3200),/Check reconciliation/);
});
test('short references are reproducible and distinct for similar original IDs',()=>{
 const id='cpay-cheque-example-0001',ref=receiptNumber(id);
 assert.match(ref,/^RC(-[0-9A-Z]{4}){3}$/);
 assert.equal(receiptNumber(id),ref);
 assert.notEqual(receiptNumber(id+'2'),ref);
});
