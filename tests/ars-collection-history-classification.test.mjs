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
