import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceRecords} from '../backend/workspaceAccess.ts';
import {invoiceSplit,arrangementLabel,retainedByMethod} from '../src/utils/receiptMetrics.ts';
import {classifyCollection,summarizeCollections,itemRefund} from '../src/utils/collectionHistory.ts';
import {reportDay} from '../src/utils/reporting.ts';
import {findEntries} from '../src/utils/shopFinder.ts';

const split={cash:1000,bankTransfer:1500,pendingCheques:0,otherCredit:800,outstandingAtIssue:800};
const sale={shopId:'s',customerId:'c',id:'i',status:'Completed',paymentMethod:'Credit Account',total:3300,wholesaleMeta:{checkoutPaymentSummary:split},items:[{costPrice:77}]};
const receipts=[['Cash',1000],['Bank Transfer',1500],['Advance Allocation',300]].map(([paymentMethod,amount],i)=>({
  id:String(i),shopId:'s',customerId:'c',invoiceId:'i',amount,paymentMethod
}));
const history={shopId:'s',returns:[],refunds:[]};
const classify=h=>receipts.map(p=>({...p,itemRefund:itemRefund(p,h),classification:classifyCollection(p,[sale],h)}));

test('a mixed invoice shows the payment split without counting an existing advance as new cash',()=>{
 assert.deepEqual(invoiceSplit(sale),[['Cash',1000],['Bank Transfer',1500],['Credit Account',800]]);
 assert.match(arrangementLabel(sale),/Cash 1000.00.*Bank Transfer 1500.00.*Credit Account 800.00/);
 assert.deepEqual(summarizeCollections(classify(history)),{received:2500,allocated:300,refunded:0,reviewCount:0});
 assert.deepEqual(retainedByMethod(classify(history)),[['Cash',1000],['Bank Transfer',1500]]);
 assert.equal(summarizeCollections(classify(undefined)).reviewCount,3);
});
test('partial refunds and pending cheques remain distinct in reporting',()=>{
 const returns=[{shopId:'s',customerId:'c',invoiceId:'i',allocations:[{paymentId:'0',amount:'25.55'}]}];
 const rows=classify({...history,returns});
 assert.deepEqual(summarizeCollections(rows),{received:2474.45,allocated:300,refunded:25.55,reviewCount:0});
 assert.equal(retainedByMethod(rows)[0][1],974.45);
 assert.deepEqual(invoiceSplit({...sale,wholesaleMeta:{checkoutPaymentSummary:{...split,pendingCheques:500,otherCredit:300}}}).slice(2),[['Pending cheque',500],['Credit Account',300]]);
});
test('staff projections keep lookup data without salary, expenses or hidden costs',()=>{
 const data={employees:[{name:'Rep',salary:55,phone:'123'}],products:[{costPrice:1,internalCode:'hidden',variants:[{costPrice:2}]}],transactions:[sale],manualExpenses:[{}],supplierPayments:[{}]};
 const cashier=workspaceRecords('Cashier',data),inventory=workspaceRecords('Inventory Staff',data);
 assert.equal(cashier.employees[0].name,'Rep');
 assert.doesNotMatch(JSON.stringify(cashier),/salary|phone|costPrice|internalCode/);
 assert.deepEqual(inventory.employees,[]);assert.deepEqual(inventory.transactions,[]);
 for(const view of [cashier,inventory]){
   assert.deepEqual(view.manualExpenses,[]);assert.deepEqual(view.supplierPayments,[]);
 }
 assert.equal(workspaceRecords('Store Manager',data).transactions[0].items[0].costPrice,77);
});
test('search links are limited by record shop and permitted task',()=>{
 const sample={shop:'s',names:{},transactions:[],products:[],customers:[],
   orders:[{id:'o',shopId:'s',poNumber:'PO-004'}],quotes:[{id:'q',shopId:'s',quoteNumber:'Q-004'}],
   records:['shipment','incoming','outgoing'].flatMap(task=>['s','other'].map(shop=>({task,recordId:'a',shop,reference:'004',detail:'sample'})))};
 const match=allowed=>findEntries({...sample,allowed},'all','004').map(r=>r.record.task).sort();
 assert.deepEqual(match(['quotations']),['quote']);
 assert.deepEqual(match(['purchases']),['purchase']);
 assert.deepEqual(match(['outstandings','shipments']),['incoming','outgoing','shipment']);
 assert.deepEqual(match([]),[]);
});
test('Sri Lanka period is correct at midnight and before 05:30',()=>{
 for(const time of ['00:00','00:15','05:29','05:30'])assert.equal(reportDay('2027-01-01T'+time+':00+05:30').slice(0,7),'2027-01');
 assert.equal(reportDay('2026-12-31T23:59:59+05:30').slice(0,7),'2026-12');
});
