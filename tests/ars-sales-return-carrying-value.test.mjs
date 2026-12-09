import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {assertReturnCarryingValue,restoreReconciledPartialSaleStock}=await tsImport('../backend/salesReturnStock.ts',import.meta.url);
const {allocateSalesReturn}=await tsImport('../backend/salesReturnJournal.ts',import.meta.url);

test('quantity-only returns must reconcile to the exact original inventory cents',()=>{
 let count=0;
 for(let qty=1;qty<=40;qty++)for(let cents=1;cents<=200;cents++){
  const cost=BigInt(qty)*BigInt(cents);
  assert.doesNotThrow(()=>assertReturnCarryingValue(qty,cents/100,cost));
  assert.throws(()=>assertReturnCarryingValue(qty,cents/100,cost+1n),/differs from original cost/);
  count++;
 }
 assert.equal(count,8000);
 for(const [q,c,v] of [[0,1,1n],[1,0,1n],[1,1.001,100n],[1,Infinity,100n],[2147483648,1,100n],[1,1,0n]])assert.throws(()=>assertReturnCarryingValue(q,c,v),/Verified sales return carrying cost/);
 assert.throws(()=>assertReturnCarryingValue(10,120,100000n),/differs from original cost/);
});
test('split Box/Piece returns conserve historical revenue, tax and cost cents',()=>{
 let count=0;
 for(let sold=1;sold<=5;sold++)for(let factor=1;factor<=24;factor++)for(const cents of [1,17,101,999,12345]){
  const base=sold*factor;let revenue=0n,tax=0n,cost=0n;
  for(let previous=0;previous<base;previous++){
   const a=allocateSalesReturn({soldQuantity:sold,unitsPerSaleUnit:factor,previousReturnedBaseQuantity:previous,returnBaseQuantity:1,netRevenue:(cents/100).toFixed(2),tax:'0.17',inventoryCost:'1.13'});
   revenue+=a.revenue;tax+=a.tax;cost+=a.cost;
   assert.equal(a.remainingBaseQuantity,base-previous-1);
   assert.equal(a.customerCredit,a.revenue+a.tax);
   count++;
  }
  assert.equal(revenue,BigInt(cents));assert.equal(tax,17n);assert.equal(cost,113n);
 }
 assert.equal(count,22500);
});
test('changed carrying cost is rejected under product lock before any stock writes',async()=>{
 const queries=[];const c={query:async(sql,args)=>{queries.push({sql,args});return {rows:[{cost_price:'120.00',variants_json:[]}],rowCount:1};}};
 const input={shopId:'shop-1',returnId:'return-1',invoiceLineIndex:0,productId:'p1',unitsPerSaleUnit:1,returnedBaseQuantity:10,actor:'tester'};
 await assert.rejects(restoreReconciledPartialSaleStock(c,input,100000n),/differs from original cost/);
 assert.equal(queries.length,1);assert.match(queries[0].sql,/FOR UPDATE/);assert.deepEqual(queries[0].args,['shop-1','p1']);
});
test('variant returns use variant cost rather than parent catalogue cost',async()=>{
 const input={shopId:'shop-1',returnId:'return-1',invoiceLineIndex:0,productId:'p1',variantId:'v1',unitsPerSaleUnit:1,returnedBaseQuantity:2,actor:'tester'};
 const calls=[];const c={query:async(sql)=>{calls.push(sql);return {rows:[{cost_price:'100.00',variants_json:[{id:'v1',costPrice:120}]}],rowCount:1};}};
 await assert.rejects(restoreReconciledPartialSaleStock(c,input,20000n),/differs from original cost/);
 assert.equal(calls.length,1);
});
test('partial return posting passes historical allocated cost and retains rollback',()=>{
 const source=readFileSync(new URL('../backend/salesReturns.ts',import.meta.url),'utf8');
 assert.match(source,/await restoreWeightedPartialSaleStock\(c,\{[^\n]+\},a.cost\)/);
 assert.match(source,/inventoryRounding:rounding/);
 assert.match(source,/costing_snapshot/);
 assert.match(source,/ROLLBACK/);
 assert.match(source,/if\(credit>0n\)throw Error/);
});
