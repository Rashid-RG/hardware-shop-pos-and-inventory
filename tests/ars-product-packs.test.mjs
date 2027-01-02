import test from 'node:test';
import assert from 'node:assert/strict';
import {newStockConfig,openingStock,packChoices,stockUnits} from '../src/utils/productPacks.ts';
import {tsImport} from 'tsx/esm/api';
import {planSharedUnitAddition,restoreSharedStock} from '../src/utils/unitConversion.ts';
import {savedSaleUnit} from '../src/utils/reporting.ts';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

import {readFileSync} from 'node:fs';

const {SavedInvoice}=await tsImport('../src/components/SavedInvoice.tsx',import.meta.url);
const {parsePackagingDraft,parseNewPackaging}=await tsImport('../backend/packagingDrafts.ts',import.meta.url);
const pack=(label,factor,retail,count=0)=>({label,factor:String(factor),retail:String(retail),count,wholesale:String(Number(retail)*0.9),dealer:''});
const packs=[pack('Pair',2,180,1),pack('Box',8,700,1),pack('Dozen',12,950,1),pack('Carton',96,8000,1)];
test('five units share stock and preserve separate rates, quantities and returns',()=>{
  const config=parseNewPackaging(newStockConfig('Piece',100,'90','80',packs));
  assert.deepEqual(config.units.map(u=>u.label),stockUnits);
  const stock=openingStock('Piece',3,packs);
  assert.equal(stock,121);
  const selection=config.units.map(u=>({unitId:u.id,quantity:'1',rate:''}));
  const sale=planSharedUnitAddition(config,stock,[],selection,false);
  assert.equal(sale.total,9930);
  assert.equal(sale.required,119);
  assert.equal(sale.remaining,2);
  assert.equal(restoreSharedStock(sale.remaining,1,96),98);
  assert.throws(()=>planSharedUnitAddition(config,118,[],selection,false),/Insufficient/);
});
test('dozen counts the selected base, including pairs. No unknown, duplicate or fractional factors',()=>{
  assert.deepEqual(packChoices('Pair'),['Box','Dozen','Carton']);
  assert.equal(openingStock('Pair',2,[pack('Dozen',12,2500,1),pack('Carton',48,9000,2)]),110);
  for(const [label,factor] of [['Pair',2],['Piece',1],['Dozen',24],['Box',''],['Box',1.5],['Carton',0],['Carton',2147483648]])
    assert.throws(()=>openingStock('Pair',0,[pack(label,factor,500)]));
  assert.throws(()=>openingStock('Piece',0,[packs[0],packs[0]]));
  assert.throws(()=>openingStock('Piece',2147483647,packs));
  assert.throws(()=>newStockConfig('Piece',10,'','',[]),/wholesale/);
  assert.throws(()=>newStockConfig('Piece',10,'9','',[{...pack('Box',20,170),wholesale:''}]),/wholesale/);
  assert.throws(()=>newStockConfig('Piece',10,'9','',[{...pack('Box',20,''),wholesale:'145'}]),/retail/);
  for(const base of stockUnits)assert.equal(parsePackagingDraft(newStockConfig(base,10,'9','',[])).units[0].label,base);
});
test('saved invoice is read only and uses original units, rates, tax and payment split',()=>{
  const tx={customerName:'Sample',date:'2027-01-01',paymentMethod:'Credit Account',subtotal:3300,total:3300,tax:10,discountAmount:10,
    items:[{productName:'Bolt',quantity:1,sellingPrice:2800,sellingUnitId:'b',sellingUnitLabel:'Box',variantUnit:'Wrong',baseUnitsPerSaleUnit:12,discount:0},
      {productName:'Bolt',quantity:2,sellingPrice:250,variantUnit:'Piece',discount:0,invoiceDescription:'<test>'}],
    wholesaleMeta:{lineMathVersion:1,checkoutPaymentSummary:{cash:200,bankTransfer:300,pendingCheques:2500,otherCredit:300,outstandingAtIssue:2800}}};
  const html=renderToStaticMarkup(createElement(SavedInvoice,{tx}));
  for(const part of ['Box','1 Box = 12 individual units','Piece','2,800.00','250.00','500.00','&lt;test&gt;','Rs. 3,300.00','Tax (saved amount)','Rs. 10.00','Includes pending cheques','Rs. 2,500.00'])assert.ok(html.includes(part),part);
  assert.match(html,/Received at issue<\/dt><dd>Rs. 500.00/);
  assert.doesNotMatch(html,/Wrong|iframe|<button|<object|<embed/);
  tx.wholesaleMeta.checkoutPaymentSummary.otherCredit=0;
  delete tx.items[1].variantUnit;
  delete tx.tax;
  delete tx.subtotal;
  const legacy=renderToStaticMarkup(createElement(SavedInvoice,{tx}));
  assert.match(legacy,/Unit not recorded/);
  assert.doesNotMatch(legacy,/Received at issue|NaN|Tax \(saved amount\)|Subtotal/);
  for(const name of ['POSView','ShopFinder','CustomerEmployeeView','ReportsView']){
    const source=readFileSync(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8');
    assert.match(source,/<SavedInvoice tx=/);
    assert.doesNotMatch(source,/<iframe|A4InvoicePreview/);
  }
});

test('new configurations enforce aliases, base identity, whole pack sizes and valid rates',()=>{
  const setup=(baseUnit,label,baseUnits,price=100)=>({baseUnit,units:[
    {id:'base',label:baseUnit,baseUnits:1,sellingPrice:10},
    {id:'extra',label,baseUnits,sellingPrice:price}
  ]});
  for(const config of [
    setup('PIECES','Pairs',3),setup('pcs','ＤＯＺ',10),setup('Pair','Dozen',24),
    setup('Piece','Box',1),setup('Box','Carton',1.5),setup('Pair','Piece',2),
    setup('Piece','pc.',5),setup('Piece','Carton',2147483648),setup('Box','Pair',2),
    setup('Piece','Box',8,0),setup('Piece','Box',8,12.345),
    {...setup('Piece','Carton',8),baseUnit:'Pair'}
  ])assert.throws(()=>parseNewPackaging(config));
  for(const config of [
    setup('Pair','Dozen',12),setup('Box','Carton',4),setup('Dozen','Box',3),
    setup('pcs','pair',2),setup('Piece','Carton',144),setup('Roll','Bundle',5)
  ])assert.deepEqual(parseNewPackaging(config),config);
  const legacy=setup('Piece','Pair',3);
  assert.deepEqual(parsePackagingDraft(legacy),legacy);
  assert.equal(savedSaleUnit({productName:'Bolts · Dozen'}),'Dozen');
  assert.equal(savedSaleUnit({productName:'Bolts · Dozen',sellingUnitLabel:'Box'}),'Box');
});

test('a dozen pairs consumes twelve pairs and uses its own tier prices',()=>{
  const config=newStockConfig('Pair',100,'90','',[{...pack('Dozen',12,1000),wholesale:'900',dealer:'840'}]);
  const select=(tier,canOverride)=>planSharedUnitAddition(config,13,[],[
    {unitId:config.units[1].id,quantity:'1',rate:'',tier}
  ],canOverride);
  assert.equal(select('wholesale',true).remaining,1);
  assert.equal(select('wholesale',true).total,900);
  assert.equal(select('dealer',true).total,840);
  assert.throws(()=>select('dealer',false),/authorized/);
});

test('saved invoices group only adjacent shared units of the same item and variant',()=>{
  const line=(id,unit,variantId='a')=>({productId:id,productName:'Steel bolt',variantId,variantSku:variantId,
    sellingUnitId:unit,sellingUnitLabel:unit,quantity:1,sellingPrice:10,discount:0});
  const tx={date:'2027-01-01',paymentMethod:'Cash',total:70,items:[
    line('x','Pair'),line('x','Box'),line('x','Piece','b'),line('y','Dozen','b'),line('x','Carton','b'),
    line('x',''),line('x','')
  ]};
  const html=renderToStaticMarkup(createElement(SavedInvoice,{tx}));
  assert.equal(html.match(/class="ars-item-name"/g).length,6);
  assert.equal(html.match(/data-continuation="true"/g).length,1);
  assert.equal(html.match(/<li /g).length,7);
  assert.ok(html.indexOf('Pair')<html.indexOf('Box')&&html.indexOf('Box')<html.indexOf('Piece'));
});

import {boxBreakdown,availableStockLabel,boxWarnings} from '../src/utils/productPacks.ts';
test('one shared count becomes boxes plus loose pieces after mixed quantities',()=>{
  const config=newStockConfig('Piece',3500,'3000','',[pack('Box',12,39600)]);
  const total=openingStock('Piece',4,[pack('Box',12,39600,8)]);
  assert.equal(total,100);
  assert.equal(boxBreakdown(total,12),'8 boxes + 4 pieces');
  assert.equal(availableStockLabel(config,total-14),'7 boxes + 2 pieces (86 pieces)');
  assert.equal(availableStockLabel(config,13),'1 box + 1 piece (13 pieces)');
  assert.equal(availableStockLabel(config,12),'1 box (12 pieces)');
  assert.equal(availableStockLabel(config,1),'1 piece');
  assert.equal(availableStockLabel(config,0),'0 pieces');
  assert.equal(boxBreakdown(12,0),'');
  assert.equal(availableStockLabel({...config,baseUnit:'Pair'},13),'13 pairs');
});
test('box warnings compare each configured tier to equivalent pieces in whole cents',()=>{
  const each={label:'Piece',baseUnits:1,prices:[300,270,250]};
  const box={label:'Box',baseUnits:12,prices:[3300,3250,'']};
  const check=()=>boxWarnings([box,each],box,'Rs.');
  assert.deepEqual(check(),['Wholesale box costs Rs. 10.00 more than 12 pieces']);
  box.prices=[3600,3240,3000];assert.deepEqual(check(),[]);
  box.prices=[3600.01,3239,3000.01];assert.deepEqual(check(),[
    'Retail box costs Rs. 0.01 more than 12 pieces','Dealer box costs Rs. 0.01 more than 12 pieces']);
  each.prices=[0.29,0,''];box.prices=[3.48,1,1];assert.deepEqual(check(),[]);
  assert.deepEqual(boxWarnings([each],{...box,baseUnits:undefined},'Rs.'),[]);
});
