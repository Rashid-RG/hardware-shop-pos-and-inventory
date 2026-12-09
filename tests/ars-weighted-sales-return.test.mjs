import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {weightedSalesReturnCost}=await tsImport('../backend/salesReturnCosting.ts',import.meta.url);
const {buildSalesReturnJournal}=await tsImport('../backend/salesReturnJournal.ts',import.meta.url);
const {moneyCents,validateJournal}=await tsImport('../backend/generalLedger.ts',import.meta.url);

test('weighted return costs match independent rational reference and conserve cents',()=>{
 let checked=0,rejected=0;
 for(let q=0;q<=25;q++)for(let r=1;r<=12;r++)for(const old of [1,17,100,123,12000])for(const incoming of [1,13,101,1000,10000]){
  const n=BigInt(q+r),before=BigInt(q*old),total=before+BigInt(incoming),rate=(2n*total+n)/(2n*n),delta=n*rate-before;
  const input={existingQuantity:q,existingUnitCost:old/100,returnedBaseQuantity:r,originalCost:BigInt(incoming)};
  if(rate===0n||delta<=0n){assert.throws(()=>weightedSalesReturnCost(input),/precision/);rejected++;}
  else{
   const c=weightedSalesReturnCost(input);
   assert.equal(BigInt(Math.round(c.newUnitCost*100)),rate);
   assert.equal(c.inventoryIncrease,delta);
   assert.equal(c.rounding,delta-BigInt(incoming));
   assert.equal(c.newQuantity,q+r);
  }
  checked++;
 }
 assert.equal(checked,7800);assert.ok(rejected>0);
});
test('changed historical return cost reweights existing stock',()=>{
 const c=weightedSalesReturnCost({existingQuantity:90,existingUnitCost:120,returnedBaseQuantity:10,originalCost:100000n});
 assert.equal(c.newUnitCost,118);assert.equal(c.inventoryIncrease,100000n);assert.equal(c.rounding,0n);
});
test('rounding is separately journaled in both directions without changing historical COGS',()=>{
 const base={netRevenue:'2.00',tax:'0.20',inventoryCost:'1.01',outstandingReceivable:'2.20',salesAccount:'4100',taxAccount:'2200',inventoryAccount:'1200',costOfGoodsAccount:'5100',receivablesAccount:'1300',customerCreditsAccount:'2300',roundingAccount:'5200'};
 for(const rounding of [-1n,0n,1n]){
  const lines=buildSalesReturnJournal({...base,inventoryRounding:rounding});
  validateJournal(lines);
  assert.equal(moneyCents(lines.find(l=>l.accountCode==='1200').debit),101n+rounding);
  assert.equal(moneyCents(lines.find(l=>l.accountCode==='5100').credit),101n);
  const variance=lines.find(l=>l.accountCode==='5200');
  if(rounding===0n)assert.equal(variance,undefined);
  else assert.equal(moneyCents(variance.credit)-moneyCents(variance.debit),rounding);
 }
 assert.throws(()=>buildSalesReturnJournal({...base,inventoryRounding:1n,roundingAccount:''}),/Missing inventory rounding/);
});
test('return cost boundaries reject unknown positive stock cost and quantity overflow',()=>{
 const base={existingQuantity:1,existingUnitCost:1,returnedBaseQuantity:1,originalCost:100n};
 for(const overrides of [{existingUnitCost:0},{existingUnitCost:1.001},{existingQuantity:2147483647},{originalCost:0n},{originalCost:1000000000000000n}])assert.throws(()=>weightedSalesReturnCost({...base,...overrides}));
});
test('weighted posting retains historical cost, evidence and transaction rollback',()=>{
 const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const s=read('backend/salesReturns.ts'),stock=read('backend/salesReturnStock.ts'),schema=read('backend/generalLedger.ts');
 assert.ok(s.indexOf('await restoreWeightedPartialSaleStock')<s.indexOf('await postJournal'));
 assert.match(s,/inventoryRounding:rounding,roundingAccount:rounding!==0n\?await map\('inventoryRounding','Expense'\)/);
 assert.match(s,/originalCostCents:snapshot.originalCost.toString\(\)/);
 assert.match(s,/costing_snapshot/);assert.match(s,/ROLLBACK/);
 assert.match(s,/if\(credit>0n\)throw Error/);
 assert.match(stock,/SELECT quantity,cost_price,variants_json FROM products WHERE shop_id=\$1 AND id=\$2 FOR UPDATE/);
 assert.match(schema,/ADD COLUMN IF NOT EXISTS costing_snapshot JSONB/);
 assert.match(schema,/ars_gl_sales_return_line_immutable BEFORE UPDATE OR DELETE/);
});
