import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildCustomerLedger} from '../src/utils/customerLedger.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('partial return and collection totals cannot exceed the original invoice',()=>{
 const customer={id:'c',shopId:'s',creditBalance:0};
 const invoice={id:'i',shopId:'s',customerId:'c',invoiceNumber:'I',date:'2026-10-01',status:'Completed',paymentMethod:'Credit Account',total:100,items:[]};
 const payment={id:'p',shopId:'s',customerId:'c',invoiceId:'i',amount:70,date:'2026-10-02',paymentMethod:'Cash'};
 const history={shopId:'s',returns:[{id:'r',shopId:'s',customerId:'c',invoiceId:'i',date:'2026-10-03',reason:'return',receivableReduction:40,total:40,customerCredit:0}],refunds:[]};
 assert.throws(()=>buildCustomerLedger(customer,[invoice],[payment],[],history),/exceeds invoice receivable/);
 assert.equal(buildCustomerLedger(customer,[invoice],[payment],[],{...history,returns:[{...history.returns[0],receivableReduction:30,total:30}]}).openingBalance,0);
});
test('return history excludes reversed journals and customer reports stay in the verified shop',()=>{
 const route=read('server.ts').split("app.get('/api/customer-return-history'")[1].split("app.get('/api/historical-receivables'")[0];
 assert.match(route,/j.posting_date=r.return_date/);
 assert.match(route,/v.source_kind='Reversal'/);
 assert.match(route,/row.returns.length!==row.return_count/);
 const report=read('src/components/CustomerReportsView.tsx');
 assert.match(report,/customer.shopId===returnHistory\?\.shopId/);
 assert.match(report,/row.repayments > 0\|\|row.refunded>0/);
 assert.doesNotMatch(report,/{label:'Net sales \(LKR\)', value:totals.sales/);
});
