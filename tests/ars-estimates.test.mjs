import test from 'node:test';
import assert from 'node:assert/strict';
import {businessEstimate,sellingEstimate,tileCount,tileOrder} from '../src/utils/estimates.ts';
import {reviewRates} from '../src/utils/quotationRates.ts';
import {estimateImportLandedCost} from '../src/utils/importLandedCost.ts';
import {savedCharges,issueAmounts} from '../src/utils/receiptMetrics.ts';
import {packDescription} from '../src/utils/productPacks.ts';

const product={id:'tile',name:'Floor',shopId:'s',quantity:1044,sharedStockUnits:{baseUnit:'Piece',units:[
  {id:'p',label:'Piece',baseUnits:1,sellingPrice:120,wholesalePrice:100},
  {id:'b',label:'Box',baseUnits:12,sellingPrice:1300,wholesalePrice:1100,dealerPrice:1020}
]}};
test('tile dimensions, waste, packaging and quoted rate agree through review',()=>{
  const tiles=tileCount(36,29,0,1,1,0);
  assert.equal(tiles,1044);
  assert.equal(tileCount(.1,.1,0,.1,.1,0),1);
  assert.equal(tileCount(.3,1,0,.1,1,0),3);
  assert.equal(tileCount(10,10,10,1,1,10),99);
  const order=tileOrder(product,tiles,'wholesale',true,'b','',4);
  assert.equal(order.stock,1044);
  assert.equal(order.item.quantity,87);
  assert.equal(order.total,95700);
  assert.equal(order.item.priceTier,'wholesale');
  assert.equal(order.item.sellingUnitLabel,'Box');
  assert.equal(order.item.baseUnitsPerSaleUnit,12);
  assert.deepEqual(reviewRates([order.item],[product],'s'),['']);
  const changed=structuredClone(product);
  changed.sharedStockUnits.units[1].baseUnits=10;
  assert.deepEqual(reviewRates([order.item],[changed],'s'),['Packaging changed']);
  assert.equal(tileOrder(product,1045,'retail',false,'b','',4).stock,1056);
  assert.equal(tileOrder(product,1045,'retail',false,'p','',4).item.quantity,1045);
  assert.equal(tileOrder(product,1044,'dealer',true,'b','',4).total,88740);
  assert.equal(packDescription('Box',12,'Piece'),'1 Box = 12 Pieces');
});
test('trade access, missing packs, missing rates and non-tile units fail closed',()=>{
  assert.throws(()=>tileOrder(product,1,'dealer',false,'b','',4),/manager/);
  assert.throws(()=>tileOrder(product,1,'dealer',true,'p','',4),/missing/);
  assert.throws(()=>tileOrder(product,1,'retail',false,'old','',4),/selling unit/);
  assert.throws(()=>tileOrder({...product,sharedStockUnits:{...product.sharedStockUnits,baseUnit:'Pair'}},1,'retail',false,'b','',4),/piece/);
  const legacy={id:'old',sellingPrice:15};
  assert.equal(tileOrder(legacy,13,'retail',false,'','tile',12).total,360);
  assert.equal(tileOrder(legacy,13,'retail',false,'','box',12).total,30);
});
test('tax uses the same subtotal and discount stages as Billing',()=>{
  assert.deepEqual(businessEstimate(1000,10,18,'invoice'),{subtotal:1000,tax:180,discount:100,total:1080});
  assert.deepEqual(businessEstimate(1000,10,18,'item'),{subtotal:900,tax:162,discount:100,total:1062});
  assert.equal(businessEstimate(.05,10,0,'item').total,.05);
  assert.equal(businessEstimate(.05,10,0,'invoice').total,.04);
  assert.equal(businessEstimate(1000,100,18,'invoice').total,180);
  for(const invalid of [-1,100.01,101,Infinity,NaN])assert.equal(businessEstimate(1000,invalid,18,'invoice'),null);
});
test('margin never divides by zero, while a 100% markup is valid',()=>{
  for(const invalid of [-1,100,101,Infinity,NaN])assert.equal(sellingEstimate(1000,invalid,'margin'),null);
  assert.equal(sellingEstimate(1000,100,'markup'),2000);
  assert.equal(sellingEstimate(1000,25,'margin'),1333.33);
});
test('foreign exchange, allocations and half-cent unit costs round in decimal',()=>{
  const estimate=(unitForeign,quantity=1,rate=302.5,fees=0)=>estimateImportLandedCost({currency:'USD',exchangeRateLkr:rate,
    freightLkr:fees,dutiesLkr:0,clearanceLkr:0,otherLkr:0,lines:[{sku:'X',quantity,unitForeign}]});
  assert.equal(estimate(1.01).goodsTotalLkr,305.53);
  assert.equal(estimate(.005,2,100).goodsTotalLkr,1);
  assert.equal(estimate(1,2,1,.01).detail[0].landedUnitCostLkr,1.01);
  assert.equal(estimate(1e-7,1000000,10).grandTotalLkr,1);
});
test('separate charges and later settlement do not change original issue amounts',()=>{
  const tx={paymentMethod:'Credit Account',paymentStatus:'PAID',total:1080,wholesaleMeta:{transportCharges:25,deliveryCharges:10,
    checkoutPaymentSummary:{cash:100,bankTransfer:150,pendingCheques:500,otherCredit:330,outstandingAtIssue:830}}};
  assert.deepEqual(savedCharges(tx),[25,10]);
  assert.equal(issueAmounts(tx).received,250);
  assert.equal(issueAmounts(tx).outstandingAtIssue,830);
  tx.wholesaleMeta.checkoutPaymentSummary.cash=500;
  assert.equal(issueAmounts(tx),undefined);
  assert.equal(issueAmounts({...tx,wholesaleMeta:undefined}),undefined);
  assert.equal(issueAmounts({...tx,wholesaleMeta:{lineMathVersion:1}}).received,0);
  assert.equal(issueAmounts({...tx,wholesaleMeta:undefined,paymentMethod:'Cash'}).received,1080);
});

import {paintEstimate,timberEstimate,orderEstimate} from '../src/utils/estimates.ts';
import {quoteLine,quotationIssue} from '../src/utils/quotationRates.ts';
import {lineProfit} from '../src/utils/reporting.ts';

test('bulk pricing follows stock pieces as a user adds and removes boxes',()=>{
  const stock={...product,saleRules:{bulkFrom:1044,bulkPercent:10}};
  const order=tileOrder(stock,1044,'wholesale',true,'b','',4,18);
  assert.equal(order.total,86130);
  assert.equal(order.bulkDiscount,10);
  assert.equal(quoteLine(order.item,stock).discount,10);
  assert.equal(quoteLine({...order.item,quantity:86},stock).discount,0);
  assert.equal(quoteLine({...order.item,discount:20},stock).discount,20);
  assert.throws(()=>tileOrder({...product,saleRules:{minimum:99}},1044,'wholesale',true,'b','',4),/minimum/);
  assert.throws(()=>tileOrder({sellingPrice:1e9},9,'retail',false,'','box',1,18),/amount limit/);
});
test('draft and save checks catch fractional quantities, combined stock overflow and invalid discounts',()=>{
  const {item}=tileOrder(product,1044,'wholesale',true,'b','',4);
  const check=(change={},discount=0)=>quotationIssue([{...item,...change}],95700,discount,112926);
  assert.equal(check(), '');
  for(const quantity of [0,-1,.1,1e9+1,Infinity])assert.match(check({quantity}),/whole quantity/);
  for(const discount of [100.01,-1,2.005])assert.match(check({discount}),/0 to 100/);
  for(const discount of [-1,.009,95700.01])assert.match(check({},discount),/invoice discount/);
  const lots={...item,quantity:100000000,sellingPrice:1};
  assert.match(quotationIssue([lots,lots],2e8,0,2e8),/total quantity/);
  assert.match(quotationIssue([item],95700,1000,94700,()=>({minimum:91})),/minimum/);
});
test('estimated costs distinguish saved per-box costs from catalog per-piece costs',()=>{
  const costs=new Map([['tile',50]]);
  const {item}=tileOrder(product,12,'wholesale',true,'b','',4);
  for(const version of [undefined,1]){
    assert.equal(lineProfit(item,costs,version),500);
    assert.equal(lineProfit({...item,costPrice:580},costs,version),520);
    assert.equal(lineProfit({...item,costPrice:0},costs,version),1100);
    assert.equal(lineProfit({...item,baseUnitsPerSaleUnit:undefined},costs,version),0);
  }
});
test('paint container options round independently and timber rounds once after multiplying',()=>{
  assert.deepEqual(paintEstimate(1,1,0,0,1,350),{liters:1,gallons:1});
  assert.deepEqual(paintEstimate(350,1,0,0,1,350),{liters:4,gallons:1});
  assert.deepEqual(paintEstimate(351,1,0,0,1,350),{liters:4,gallons:2});
  assert.equal(paintEstimate(1,1,1,0,1,350),null);
  assert.equal(timberEstimate(6,12,1,1,11.95),5.98);
  assert.equal(timberEstimate(12,4,2,10,3500),23333.33);
  assert.equal(timberEstimate(12,4,2,.5,3500),null);
});
test('EOQ and safety stock retain exact integer boundaries',()=>{
  assert.deepEqual(orderEstimate(365,.05,.10,7),{eoq:20,point:10,safety:3});
  assert.deepEqual(orderEstimate(100,.01,.02,0),{eoq:10,point:1,safety:1});
  assert.equal(orderEstimate(50,1,0,1),null);
});
