import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tsImport} from 'tsx/esm/api';
const {classifyCollection,summarizeCollections}=await tsImport('../src/utils/collectionHistory.ts',import.meta.url);
const payment={id:'p',shopId:'s',customerId:'c',invoiceId:'i',amount:10.25,paymentMethod:'Cash'};
const invoice={id:'i',shopId:'s',customerId:'c',status:'Completed'};
const history={shopId:'s',returns:[],refunds:[]};
const refund={id:'r',shopId:'s',customerId:'c',invoiceId:'i',paymentId:'p',amount:10.25,date:'2026-12-09'};
test('receipt classification preserves original amounts and separates refunds and advances',()=>{
 assert.equal(classifyCollection(payment,[invoice],history),'Received');
 assert.equal(classifyCollection({...payment,paymentMethod:'Advance Allocation'},[invoice],history),'Advance allocation');
 assert.equal(classifyCollection(payment,[{...invoice,status:'Refunded'}],{...history,refunds:[refund]}),'Refunded');
 assert.deepEqual(summarizeCollections([{amount:0.1,classification:'Received'},{amount:0.2,classification:'Received'},{amount:10.25,classification:'Refunded'},{amount:15,classification:'Advance allocation'},{amount:99,classification:'Review'}]),{received:0.3,refunded:10.25,allocated:15,reviewCount:1});
});
test('missing or mismatched evidence cannot inflate retained cash',()=>{
 const refunded={...invoice,status:'Refunded'};
 for(const [p,inv,h] of [[payment,[invoice],undefined],[payment,[refunded],history],[payment,[refunded],{...history,refunds:[{...refund,amount:1}]}],[payment,[refunded],{...history,refunds:[refund,refund]}],[payment,[invoice],{...history,refunds:[refund]}],[payment,[{...invoice,customerId:'other'}],history],[{...payment,amount:1.001},[invoice],history]])assert.equal(classifyCollection(p,inv,h),'Review');
});
test('history and forecast use classified evidence rather than gross recorded payments',()=>{
 const s=readFileSync(new URL('../src/components/OutstandingWorkspace.tsx',import.meta.url),'utf8');
 assert.match(s,/const historyReady=!!returnState.history&&!classified.some/);
 assert.match(s,/forecast=r&&historyReady\?collectionRunRate\(r.asOf,r.invoices,retained,r.customers\)/);
 assert.match(s,/payments=\{retained\}/);
 assert.match(s,/Non-cash advance allocations/);
 assert.match(s,/Not net cash flow/);
});

test('cleared cheque receipts require matching clearance and refund evidence',()=>{
 const p={...payment,paymentMethod:'Cheque'};
 const q={shopId:'s',paymentId:'p',customerId:'c',invoiceId:'i',status:'Cleared',amount:10.25,clearanceReviewRequired:false,refundReviewRequired:false,refundedAmount:0};
 assert.equal(classifyCollection(p,[invoice],history,[q]),'Received');
 for(const bad of [undefined,[],[{...q,amount:10.24}],[{...q,clearanceReviewRequired:true}],[{...q,shopId:'other'}],[{...q,status:'Deposited'}],[q,q]])assert.equal(classifyCollection(p,[invoice],history,bad),'Review');
 const refundedInvoice={...invoice,status:'Refunded'},refundedHistory={...history,refunds:[refund]};
 assert.equal(classifyCollection(p,[refundedInvoice],refundedHistory,[{...q,refundedAmount:10.25}]),'Refunded');
 assert.equal(classifyCollection(p,[refundedInvoice],refundedHistory,[q]),'Review');
});
test('clearance evidence guards replay, account identity and the event chronology',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const db=read('backend/db.ts'),wrapper=read('backend/customerChequeEvidence.ts'),sql=read('backend/services/clearedCustomerChequeEvidence.mjs'),ui=read('src/components/ChequeManagementPanel.tsx');
 assert.match(wrapper,/import \{clearedCustomerChequeEvidence\} from '\.\/services\/clearedCustomerChequeEvidence\.mjs';/);
 assert.match(wrapper,/SELECT \(\$\{clearedCustomerChequeEvidence\}\) AS verified FROM ars_customer_cheques q/);
 assert.match(wrapper,/if\(row\?\.verified!==true\)throw Error/);
 assert.match(db,/await assertClearedCustomerChequeEvidence\(client,p.shopId,chequeClearance.chequeId\)/);
 assert.match(db,/chequeClearance&&!alreadyCleared/);
 assert.match(db,/if\(usedAdvance.rowCount\)throw Error\('Advance-funded invoice refund requires allocation reconciliation.'\)/);
 assert.match(sql,/m.amount=p.amount AND m.effective_date=p.date/);
 assert.match(sql,/e.previous_status='Received' AND e.next_status='Deposited'/);
 assert.match(sql,/m.mapping_kind='receivables' AND m.source_id='control'/);
 assert.match(sql,/v.id='refund-collection:'\|\|p.id/);
 assert.match(ui,/Clearance evidence requires reconciliation/);
});
test('item payouts reduce retained receipts without rewriting original receipt amounts',async()=>{
 const {itemRefund}=await tsImport('../src/utils/collectionHistory.ts',import.meta.url);
 const line={shopId:'s',customerId:'c',invoiceId:'i',allocations:[{paymentId:'p',amount:'3.15'}]};
 const partial={...history,returns:[line,{...line,shopId:'foreign'}]};
 assert.equal(itemRefund(payment,partial),3.15);
 assert.equal(classifyCollection(payment,[invoice],partial),'Partially refunded');
 assert.deepEqual(summarizeCollections([{...payment,itemRefund:3.15,classification:'Partially refunded'}]),{received:7.1,refunded:3.15,allocated:0,reviewCount:0});
 const more=amount=>({...history,returns:[line,{...line,allocations:[{paymentId:'p',amount}]}]});
 assert.equal(classifyCollection(payment,[invoice],more('7.10')),'Refunded');
 assert.equal(classifyCollection(payment,[invoice],more('7.11')),'Review');
});
