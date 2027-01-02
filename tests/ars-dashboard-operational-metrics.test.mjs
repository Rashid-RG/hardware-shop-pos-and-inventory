import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {dashboardStockMetrics}=await tsImport('../src/utils/dashboardStock.ts',import.meta.url);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const variant=(quantity,costPrice,sellingPrice)=>({quantity,costPrice,sellingPrice});
test('independent variant quantities and costs reconcile exactly',()=>{
 let cases=0;
 for(let a=1;a<=20;a++)for(let b=1;b<=20;b++)for(const ca of [101,999,70000])for(const cb of [105,333,100000]){
  const p={quantity:a+b,costPrice:ca/100,sellingPrice:ca/100,variants:[variant(a,ca/100,(ca+10)/100),variant(b,cb/100,(cb+20)/100)]};
  const m=dashboardStockMetrics([p]);
  assert.equal(m.inventoryValue,(a*ca+b*cb)/100);
  assert.equal(m.potentialProfit,(a*10+b*20)/100);cases++;
 }
 assert.equal(cases,3600);
});
test('shared stock uses only the base selling rate, never a box rate',()=>{
 const p={quantity:55,costPrice:700,sellingPrice:10000,sharedStockUnits:{baseUnit:'Piece',units:[{baseUnits:10,sellingPrice:10000},{baseUnits:1,sellingPrice:1100}]}};
 const m=dashboardStockMetrics([p]);
 assert.equal(m.inventoryValue,38500);assert.equal(m.potentialProfit,22000);
 const missing=dashboardStockMetrics([{...p,sharedStockUnits:{...p.sharedStockUnits,units:p.sharedStockUnits.units.slice(0,1)}}]);
 assert.equal(missing.inventoryValue,38500);assert.equal(missing.potentialProfit,null);
});
test('unverified quantities, costs and price precision are not silently shown as zero',()=>{
 const p={quantity:5,costPrice:10,sellingPrice:20};
 for(const bad of [{...p,costPrice:0},{...p,costPrice:1.001},{...p,quantity:-1},{...p,variants:[variant(4,10,20)]},{...p,quantity:2147483647,costPrice:9999999999.99}]){
  assert.equal(dashboardStockMetrics([bad]).inventoryValue,null);
  assert.equal(dashboardStockMetrics([bad]).potentialProfit,null);
 }
 assert.equal(dashboardStockMetrics([{...p,quantity:0,costPrice:0}]).inventoryValue,0);
});
test('dashboard and sales exports use aligned operational terminology and marked invoice arithmetic',()=>{
 const d=read('src/components/DashboardView.tsx'),r=read('src/components/ReportsView.tsx');
 assert.match(d,/dashboardStockMetrics\(products\)/);
 assert.match(d,/lineRevenue\(item,t.wholesaleMeta\?\.lineMathVersion\)/);
 assert.match(d,/inventoryValue===null\?'Review costs'/);
 assert.match(d,/stockPotentialProfit===null\?'Review prices'/);
 assert.match(d,/Partial returns are not deducted/);
 assert.match(r,/sumMoney\(filteredTx.map\(calcProfit\)\)/);
 assert.match(r,/Invoice total incl. tax \(LKR\)/);
 assert.match(r,/csvPreamble:\[\['Scope',operationalNote\]\]/);
 assert.match(r,/label: 'Operating estimate'/);
 assert.equal((r.match(/show:financial&&!selectedCustomer/g)||[]).length,2);
 assert.match(r,/filter\(kpi=>kpi.show\)/);
});
