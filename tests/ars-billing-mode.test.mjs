import * as hardware from '../src/utils/hardwareSales.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {billingModes,catalogRate,checkBillRate,repriceInvoice,cashTender,checkSaleMode,priceSource} from '../src/utils/billingMode.ts';
import {snapshotInvoiceLines,restoreInvoiceLines} from '../src/utils/invoiceDraftWorkspace.ts';
import {parseEditableInvoiceDraft} from '../backend/invoiceDraftStore.mjs';
import {invoiceLinePricing,invoiceTotals,sumMoney} from '../src/utils/invoiceTotals.ts';
import {deductSharedStock} from '../src/utils/unitConversion.ts';
const prices=(sellingPrice,wholesalePrice,dealerPrice)=>({sellingPrice,wholesalePrice,dealerPrice});
const shopId='s1';
const products=[
 {shopId,id:'pipe',name:'PVC pipe',quantity:80,costPrice:700,...prices(1000,900,850)},
 {shopId,id:'cement',name:'Cement',quantity:10,costPrice:2100,...prices(5500,4900,4800),variants:[{id:'bag',name:'50 kg',quantity:10,costPrice:2100,...prices(2500,2400,2350)}]},
 {shopId,id:'paint',name:'Paint',quantity:24,costPrice:800,...prices(1200,1100,1050),sharedStockUnits:{baseUnit:'L',units:[{id:'litre',label:'L',baseUnits:1,...prices(1200,1100,1050)},{id:'tin',label:'4 L',baseUnits:4,...prices(4500,4200,4000)}]}}
];
const lines=products.map((product,i)=>({product,quantity:[2,5,1][i],discount:0,variantId:i===1?'bag':undefined,sellingUnitId:i===2?'tin':undefined,invoiceDescription:'Keep me'}));
const amount=cart=>sumMoney(cart.map(l=>invoiceLinePricing(l.customUnitPrice??l.unitPrice,l.quantity,l.discount,l.discountAmount).lineTotal));
test('same invoice switches across all modes, preserving units, quantity, descriptions and stock',()=>{
 const before=structuredClone(lines);
 let cart=lines;
 for(const mode of [...billingModes,'retail']){
   cart=repriceInvoice(cart,mode,true,products);
   assert.equal(amount(cart),{retail:19000,wholesale:18000,dealer:17450}[mode]);
   for(const line of cart){
     assert.equal(line.invoiceDescription,'Keep me');
     checkBillRate(priceSource(line.product,line.variantId,line.sellingUnitId),mode,line);
   }
   assert.deepEqual(cart.map(l=>l.quantity),[2,5,1]);
   assert.equal(deductSharedStock(24,[{quantity:cart[2].quantity,baseUnits:4}]),20);
 }
 assert.deepEqual(lines,before);
});
test('missing rate on last line, wrong shop, invalid SKU and unauthorized trade prices fail without mutation',()=>{
 const current=repriceInvoice(lines,'retail',false,products);
 const original=structuredClone(current),updated=structuredClone(products);
 delete updated[2].sharedStockUnits.units[1].dealerPrice;
 assert.throws(()=>repriceInvoice(current,'dealer',true,updated),/Paint/);
 assert.throws(()=>repriceInvoice(current,'dealer',false,products),/Manager/);
 assert.throws(()=>repriceInvoice(current,'retail',false,products.map(p=>({...p,shopId:'other'}))),/unavailable/);
 assert.throws(()=>priceSource(products[1],'missing'));
 assert.throws(()=>priceSource(products[2],undefined,'missing'));
 assert.deepEqual(current,original);
});
test('stored draft round-trips rates for single items, variants and shared units',()=>{
 for(const mode of billingModes){
  const cart=repriceInvoice(lines,mode,true,products);
  const draft=parseEditableInvoiceDraft({schema:1,lines:snapshotInvoiceLines(cart),paymentMethod:'Cash',discountMode:'amount',discountInput:'0',wholesaleMeta:{billingMode:mode,receiptFormat:'thermal',cashTendered:'20000'}});
  assert.equal(draft.wholesaleMeta.billingMode,mode);
  assert.equal(draft.wholesaleMeta.cashTendered,'20000');
  const restored=restoreInvoiceLines(draft,products,shopId,true);
  assert.deepEqual(restored.warnings,[]);
  assert.equal(amount(restored.cart),amount(cart));
  if(mode!=='retail')assert.throws(()=>restoreInvoiceLines(draft,products,shopId,false));
  assert.throws(()=>parseEditableInvoiceDraft({...draft,wholesaleMeta:{billingMode:'unknown'}}));
 }
});
test('stale, substituted and manipulated rates rejected during confirmation',()=>{
 const line=repriceInvoice(lines,'dealer',true,products)[0];
 assert.throws(()=>checkBillRate({...products[0],dealerPrice:840},'dealer',line));
 assert.throws(()=>checkBillRate(products[0],'wholesale',line));
 assert.throws(()=>checkBillRate(products[0],'dealer',{...line,customUnitPrice:1}));
 for(const rate of [0,NaN,-1,Infinity,1.501,1e10])assert.throws(()=>catalogRate({sellingPrice:rate},'retail'));
});
test('retail walk-in is explicit, paid and protected; legacy, credit and trade stay restricted',()=>{
 assert.equal(checkSaleMode('retail','cust-walkin','Cash','PAID',true,false),true);
 assert.equal(checkSaleMode(undefined,'cust-walkin','Cash','PAID',true,true),false);
 for(const [mode,method,status,protectedRequest] of [['wholesale','Cash','PAID',true],['retail','Credit Account','PAID',true],['retail','Cash','UNPAID',true],['retail','Cash','PAID',false],['unknown','Cash','PAID',true]])
  assert.throws(()=>checkSaleMode(mode,'cust-walkin',method,status,protectedRequest,true));
 assert.throws(()=>checkSaleMode('dealer','c','Cash','PAID',true,false));
});
test('line discounts, invoice discount and cash change remain exact across a switch',()=>{
 const cart=repriceInvoice([{...lines[0],discount:10,discountAmount:5}],'wholesale',true,products);
 assert.equal(amount(cart),1615);
 const {total}=invoiceTotals(amount(cart),0,15);
 assert.equal(total,1600);
 assert.deepEqual(cashTender('2000',total),{paid:2000,change:400});
 assert.deepEqual(cashTender('',total),{paid:1600,change:0});
 assert.deepEqual(cashTender('20.10',20.09),{paid:20.1,change:0.01});
 for(const text of ['1599.99','-10','NaN','2000.001','1e4'])assert.throws(()=>cashTender(text,total));
});

// Exercise the actual route up to the PostgreSQL boundary with an isolated catalog.
// No network, database, desktop installation or real customer is involved.
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import * as money from '../src/utils/invoiceTotals.ts';
import {baseQuantity} from '../src/utils/unitConversion.ts';
import {isBillingMode} from '../src/utils/billingMode.ts';
const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const routeStart=server.indexOf("app.post('/api/transactions',");
const routeBody=server.slice(server.indexOf('async (req, res) => {',routeStart),server.indexOf('    const result=await checkoutTransaction(',routeStart));
const snippet=(start,end)=>server.slice(server.indexOf(start),server.indexOf(end,server.indexOf(start)));
const compile=stripTypeScriptTypes(
  snippet('const normalizePaymentStatus =','type InvoicePdfMeta')+
  snippet('const validateCheckoutPayload =','const normalizeProductVariants =')+
  'const issue='+routeBody+'return res.json(tx); } catch(error){throw error;} };'
);
async function issue(mode,role,changes={}){
 const cartItems=repriceInvoice(lines,mode,true,products);
 const reviewedTotal=amount(cartItems);
 const deps={...money,...hardware,reportDay:()=>'2026-12-30',checkSaleMode,checkBillRate,cashTender,isBillingMode,catalogRate,baseQuantity,randomUUID,createHash,
   databaseWriteHealthy:true,desktopCheckpoint:false,validChequeRequestId:()=>true,
   db:{products,customers:[{shopId,id:'registered',name:'Registered shop'}],employees:[{shopId,id:'rep',name:'Rep'}],settings:{taxRate:0}},
   pool:{query:async()=>({rowCount:0})},getActiveShopContext:()=>({activeShopId:shopId,activeShopName:'Test shop'}),
   chequeShopAccess:()=>({shopId}),roundMoney:x=>Math.round(x*100)/100};
 const handle=new Function(...Object.keys(deps),compile+';return issue;')(...Object.values(deps));
 const body={cartItems,reviewedTotal,wholesaleMeta:{billingMode:mode,receiptFormat:mode==='retail'?'thermal':'a4'},
   customerId:mode==='retail'?'cust-walkin':'registered',salesRepId:mode==='retail'?undefined:'rep',
   requestId:randomUUID(),cashReceived:20000,paymentMethod:'Cash',paymentStatus:'PAID',...changes};
 let status=200;
 return handle({body,authUser:{role,email:'test@example.invalid',name:'Counter'}},{status(n){status=n;return this},json(value){return {status,value}}});
}
test('server turns a retail cart into a paid walk-in invoice with exact change and no credit identity',async()=>{
 const {status,value}=await issue('retail','Cashier',{customerName:'Ignored',customerPhone:'Ignored'});
 assert.equal(status,200,value.error);
 assert.equal(value.customerName,'Walk-in Customer');
 assert.equal(value.customerPhone,undefined);
 assert.equal(value.changeDue,1000);
 assert.equal(value.total,19000);
 assert.equal(value.wholesaleMeta.receiptFormat,'thermal');
 assert.deepEqual(value.items.map(l=>l.sellingPrice),[1000,2500,4500]);
});
test('server recomputes trade rates, totals and selling-unit cost snapshots',async()=>{
 for(const mode of ['wholesale','dealer']){
  const {status,value}=await issue(mode,'Store Manager');
  assert.equal(status,200,value.error);
  assert.equal(value.total,mode==='dealer'?17450:18000);
  assert.equal(value.wholesaleMeta.billingMode,mode);
  assert.equal(value.items[2].costPrice,3200);
  assert.deepEqual(value.items.map(l=>l.priceOverride.tier),[mode,mode,mode]);
  assert.equal(value.salesRepId,'rep');
 }
});
test('no sale constructed for unauthorized or stale prices, missing trade details, short cash or anonymous debt',async()=>{
 const changed=repriceInvoice(lines,'dealer',true,products);
 changed[0].customUnitPrice=5;
 for(const [mode,role,extra] of [
  ['dealer','Store Manager',{cartItems:changed}],['dealer','Cashier',{}],['wholesale','Store Manager',{salesRepId:''}],
  ['wholesale','Store Manager',{customerId:'cust-walkin'}],['retail','Cashier',{cashReceived:18999}],
  ['retail','Cashier',{reviewedTotal:100}],['retail','Cashier',{paymentMethod:'Credit Account'}],
  ['retail','Cashier',{wholesaleMeta:{}}]
 ]){
   const {status,value}=await issue(mode,role,extra);
   assert.ok([400,403,409].includes(status),JSON.stringify(value));
   assert.ok(value.error);
 }
});
test('a manager can record a handwritten bill, but cashiers cannot supply a paper reference or minimum override',async()=>{
 const wholesaleMeta={billingMode:'retail',paperReference:' P-405 ',paperDate:'2026-12-20'};
 assert.equal((await issue('retail','Cashier',{wholesaleMeta})).status,403);
 assert.equal((await issue('retail','Store Manager',{wholesaleMeta:{...wholesaleMeta,minimumReason:'ok'}})).status,403);
 assert.equal((await issue('retail','Store Manager',{wholesaleMeta:{...wholesaleMeta,paperDate:'2027-01-01'}})).status,400);
 const sale=await issue('retail','Store Manager',{wholesaleMeta});
 assert.equal(sale.status,200,sale.value.error);
 assert.equal(sale.value.wholesaleMeta.paperReference,'P-405');
 assert.equal(sale.value.wholesaleMeta.paperDate,'2026-12-20');
});
test('checkout calculates bulk pricing from shop stock units and rejects an outdated reviewed total',async()=>{
 products[0].saleRules={measure:'m',bulkFrom:2,bulkPercent:10};
 try{
  assert.equal((await issue('retail','Cashier')).status,409);
  const bill=await issue('retail','Cashier',{reviewedTotal:18800});
  assert.equal(bill.status,200,bill.value.error);
  assert.equal(bill.value.items[0].discount,10);
  assert.equal(bill.value.items[0].quantity,2);
  assert.equal(bill.value.items[0].variantUnit,'cm');
  assert.match(bill.value.items[0].productName,/0\.02 m/);
  assert.equal(bill.value.total,18800);
 }finally{delete products[0].saleRules;}
});
