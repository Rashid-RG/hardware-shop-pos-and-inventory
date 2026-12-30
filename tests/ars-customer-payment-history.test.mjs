import {receiptNumber} from '../src/utils/receiptReference.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const {paymentRows,CustomerPaymentHistory}=await tsImport('../src/components/CustomerPaymentHistory.tsx',import.meta.url);
const pay={id:'pay1',customerId:'c',shopId:'s',date:'2026-12-30',amount:300,paymentMethod:'Cash',invoiceId:'i',createdBy:'Shop manager'};
const invoice={shopId:'s',customerId:'c',id:'i',invoiceNumber:'INV-18',status:'Completed'};
const props={shopId:'s',customer:{id:'c',shopId:'s',name:'Test customer'},returns:{shopId:'s',refunds:[],returns:[]},invoices:[invoice],payments:[pay],settings:{},receipt:()=>assert.fail('Unexpected reprint')};
const evidence={accounts:new Map([['pay1','Main Cash']]),cheques:[]};
const rows=(changes={},filter={},e=evidence)=>paymentRows({...props,...changes},{query:'',from:'',to:'',method:'',...filter},e);
test('payment history shows only the selected customer in the active shop and never counts invoices',()=>{
 const r=rows({payments:[pay,{...pay,customerId:'b'},{...pay,shopId:'t'}]});
 assert.equal(r.length,1);
 assert.deepEqual([r[0].day,r[0].invoice,r[0].account,r[0].amount,r[0].classification],['2026-12-30','INV-18','Main Cash',300,'Received']);
 assert.equal(rows({shopId:'other'}).length,0);
 assert.equal(rows({payments:[]}).length,0);
});
test('search uses original references, account and actor, with inclusive business dates and method',()=>{
 for(const query of ['INV-18','PAY1','main cash','manager'])assert.equal(rows({},{query,method:'Cash',from:pay.date,to:pay.date}).length,1);
 for(const filter of [{query:'missing'},{method:'Cheque'},{to:'2026-12-29'},{from:'2026-12-31'}])assert.equal(rows({},filter).length,0);
 assert.equal(rows({payments:[{...pay,invoiceId:null,receiptSnapshot:{invoiceNumber:'BILL-1'}}]})[0].invoice,'BILL-1');
 assert.equal(rows({},{},{accounts:new Map(),cheques:[]})[0].account,'No linked account');
});
test('missing evidence, refunds, advances and uncleared cheques cannot inflate receipts',()=>{
 assert.equal(rows({returns:undefined})[0].classification,'Review');
 const refunds=[{shopId:'s',customerId:'c',invoiceId:'i',paymentId:'pay1',amount:300}];
 assert.equal(rows({returns:{...props.returns,refunds},invoices:[{...invoice,status:'Refunded'}]})[0].classification,'Refunded');
 assert.equal(rows({payments:[{...pay,paymentMethod:'Advance Allocation'}]})[0].classification,'Advance allocation');
 const cheque={payments:[{...pay,paymentMethod:'Cheque'}]};
 const q={...pay,paymentId:'pay1',status:'Deposited',clearanceReviewRequired:false,refundReviewRequired:false,refundedAmount:0};
 assert.equal(rows(cheque,{}, {...evidence,cheques:[q]})[0].classification,'Review');
 assert.equal(rows(cheque,{}, {...evidence,cheques:[{...q,status:'Cleared'}]})[0].classification,'Received');
});
test('read-only receipt controls and empty, review and paginated views render correctly',()=>{
 const render=changes=>renderToStaticMarkup(createElement(CustomerPaymentHistory,{...props,token:'demo',...changes}));
 const html=render({});
 for(const s of ['INV-18','Reprint receipt '+receiptNumber('pay1'),'Download receipt '+receiptNumber('pay1'),'Retained receipts','Rs. 300.00'])assert.ok(html.includes(s),s);
 assert.doesNotMatch(html,/Save Payment|Record credit repayment/);
 assert.match(render({payments:[]}),/No credit payments recorded/);
 assert.match(render({returns:undefined}),/Totals unavailable/);
 assert.match(render({payments:Array.from({length:26},(_,id)=>({...pay,id:String(id)}))}),/25 of 26/);
 assert.doesNotMatch(render({shopId:'other'}),/INV-18/);
});
test('account lookup is read only, manager only and requires same shop, record, amount and day',()=>{
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const route=source.slice(source.indexOf("app.get('/api/customers/:id/payment-destinations'"),source.indexOf("app.get('/api/customer-return-history'"));
 for(const rule of ["requireRole(['Super Admin','Store Manager'])",'chequeShopAccess(req)','if(!scope)','no-store','m.shop_id=p.shop_id','m.source_id=p.id',"m.movement_kind='Customer Collection'",'a.shop_id=m.shop_id','COUNT(*)=1','MAX(m.amount)=p.amount','MAX(m.effective_date)=p.date','p.shop_id=$1 AND p.customer_id=$2','[scope.shopId,req.params.id]'])assert.ok(route.includes(rule),rule);
 assert.doesNotMatch(route,/\b(INSERT|UPDATE|DELETE)\b/i);
});
