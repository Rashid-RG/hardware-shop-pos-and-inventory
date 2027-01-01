import test from 'node:test';
import assert from 'node:assert/strict';
import {tasks,allowedTask,awaitingDelivery} from '../src/utils/workflowTasks.ts';
import {findEntries} from '../src/utils/shopFinder.ts';
import {quoteRate,reviewRates} from '../src/utils/quotationRates.ts';

test('each workflow has one named search result and cannot appear without its destination',()=>{
  const names={inventory:'Stock Management','customer-outstandings':'Customer Outstandings','warehouse-receiving':'Warehouse Receiving',purchases:'Suppliers & Purchasing'};
  const allowed=[...new Set(Object.values(tasks).map(([tab])=>tab))];
  const catalog={shop:'main',products:[],customers:[],transactions:[],allowed,names};
  for(const [id,[tab,label]] of Object.entries(tasks)){
    const matches=c=>findEntries(c,'all',label).filter(e=>e.label.toLowerCase()===label.toLowerCase());
    const results=matches(catalog);
    assert.equal(results.length,1,label);
    assert.equal(results[0].id,names[tab]?.toLowerCase()===label.toLowerCase()?tab:'task/'+id);
    assert.equal(matches({...catalog,allowed:allowed.filter(t=>t!==tab)}).length,0);
    assert.equal(findEntries(catalog,'payment',label).length,0);
  }
  for(const invalid of ['constructor','__proto__','missing'])assert.equal(allowedTask(invalid,allowed),false);
});

const product={id:'a',shopId:'s',name:'Bolts',sellingPrice:300,wholesalePrice:275,dealerPrice:250};
const packed={...product,sharedStockUnits:{units:[
  {id:'box',label:'Box',baseUnits:12,sellingPrice:3500,wholesalePrice:3200},
  {id:'single',label:'Piece',baseUnits:1,sellingPrice:300,wholesalePrice:275,dealerPrice:250}
]}};
test('quotation prices follow configured units and trade permissions without a retail fallback',()=>{
  assert.equal(quoteRate(product,'retail',false).sellingPrice,300);
  assert.equal(quoteRate(product,'dealer',true).sellingPrice,250);
  assert.equal(quoteRate(packed,'wholesale',true,'box').sellingPrice+2*quoteRate(packed,'wholesale',true,'single').sellingPrice,3750);
  assert.throws(()=>quoteRate(product,'dealer',false));
  assert.throws(()=>quoteRate(packed,'dealer',true,'box'));
  assert.throws(()=>quoteRate(packed,'retail',true));
  assert.throws(()=>quoteRate({...product,status:'Inactive'},'retail',true));
  assert.throws(()=>quoteRate({...product,variants:[{id:'different'}]},'retail',true));
});
test('quotation review detects shop, unit and price changes without overwriting agreed prices',()=>{
  const line=Object.freeze({productId:'a',sellingPrice:3200,priceTier:'wholesale',sellingUnitId:'box',sellingUnitLabel:'Box',baseUnitsPerSaleUnit:12});
  const standard=Object.freeze({productId:'a',sellingPrice:275,priceTier:'wholesale'});
  assert.deepEqual(reviewRates([line],[packed],'s'),['']);
  assert.deepEqual(reviewRates([line],[packed],'other'),['Product unavailable']);
  assert.deepEqual(reviewRates([{...line,baseUnitsPerSaleUnit:10}],[packed],'s'),['Packaging changed']);
  assert.deepEqual(reviewRates([standard],[{...product,wholesalePrice:280}],'s'),['Current rate Rs. 280.00']);
  assert.equal(standard.sellingPrice,275);
});

test('home and purchasing agree on orders awaiting goods',()=>{
  const rows=['Pending','Ordered','Partially Received','Received','Cancelled'].map(status=>({status}));
  assert.deepEqual(rows.filter(awaitingDelivery).map(row=>row.status),['Ordered','Partially Received']);
});
