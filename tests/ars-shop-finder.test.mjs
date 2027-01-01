import test from 'node:test';
import assert from 'node:assert/strict';
import {findEntries,rupees} from '../src/utils/shopFinder.ts';
const records=row=>[{...row,shopId:'main',id:'one'},{...row,shopId:'second',id:'other'},{...row,id:'missing'}];
const data={
 shop:'main',names:{inventory:'Stock Management','customer-outstandings':'Customer Outstandings',reports:'Reports',partners:'Partner Capital'},
 allowed:['customers','inventory','reports','customer-outstandings'],
 customers:records({name:'Test Buyer',phone:'+94 77 123 4567',creditBalance:300}),
 products:records({name:'Steel bolts',sku:'ab-03',quantity:2,reorderLevel:3,variants:[{barcode:'2223666'}]}),
 transactions:records({invoiceNumber:'INV-045',customerName:'Test Buyer',date:'2026-12-30',total:3750})
};
test('shop finder excludes other branches and records without a shop',()=>{
 for(const mode of ['all','stock','payment','invoices','low']){
   const matches=findEntries(data,mode,'').filter(e=>e.kind!=='task');
   assert.equal(matches.length,mode==='all'?3:1);
   assert.ok(matches.every(e=>e.id==='one'));
   assert.deepEqual(findEntries({...data,shop:''},mode,''),[]);
 }
});
test('exact invoice, phone, item and task matches work across formats',()=>{
 for(const [q,kind] of [['INV045','invoice'],['0771234567','customer'],['AB03','stock'],['2223666','stock'],['balance','task']]){
   assert.equal(findEntries(data,'all',q)[0].kind,kind);
 }
 assert.equal(findEntries(data,'all','outstanding')[0].label,'Customer Outstandings');
 assert.equal(rupees(3750),'Rs. 3,750.00');
});
test('stock staff cannot search customer or invoice records and cashiers cannot search inventory modules',()=>{
 const stock={...data,allowed:['inventory']};
 for(const mode of ['invoices','payment'])assert.deepEqual(findEntries(stock,mode,''),[]);
 assert.deepEqual(findEntries(stock,'all','buyer'),[]);
 const cashier={...data,allowed:['reports','customers']};
 assert.deepEqual(findEntries(cashier,'stock',''),[]);
 assert.deepEqual(findEntries(cashier,'all','capital'),[]);
 assert.deepEqual(findEntries(cashier,'all','stock'),[]);
});
test('payment excludes walk-ins and settled accounts, low stock excludes available items',()=>{
 const c={...data,customers:[{...data.customers[0],id:'cust-walkin'},{...data.customers[0],creditBalance:0}],products:[{...data.products[0],quantity:10}]};
 assert.deepEqual(findEntries(c,'payment',''),[]);
 assert.deepEqual(findEntries(c,'low',''),[]);
});
