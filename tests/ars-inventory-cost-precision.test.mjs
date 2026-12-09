import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {allocateReceiptCost,weightedAverageReceiptCost,inventoryLineValue} from '../backend/receiptCosting.ts';
const [receiving,valuation,panel]=["backend/partialReceiving.ts","backend/inventoryValuation.ts","src/components/InventoryValuationPanel.tsx"].map(path=>readFileSync(new URL('../'+path,import.meta.url),'utf8'));
test('cumulative receipt allocation conserves every approved landed-cost cent',()=>{
 let cases=0;
 for(let ordered=1;ordered<=40;ordered++)for(let total=1;total<=200;total+=3){
  let sum=0;
  for(let prior=0;prior<ordered;prior++){
   const amount=allocateReceiptCost({landedTotal:total/100,orderedQuantity:ordered,previouslyReceived:prior,receivingQuantity:1});
   const expected=Number(BigInt(total)*BigInt(prior+1)/BigInt(ordered)-BigInt(total)*BigInt(prior)/BigInt(ordered));
   assert.equal(Math.round(amount*100),expected);sum+=expected;cases++;
  }
  assert.equal(sum,total);
 }
 assert.equal(cases,54940);
});
test('weighted carrying costs agree with an independent exact ratio or reject sub-cent cost',()=>{
 let cases=0,rejected=0;
 for(let q=0;q<=30;q++)for(let received=1;received<=20;received++)for(const old of [1,13,99,105,333])for(const cost of [1,17,100,1234]){
  const n=BigInt(q+received),total=BigInt(q*old+cost),expected=(2n*total+n)/(2n*n);
  const input={existingQuantity:q,existingUnitCost:old/100,receivedBaseQuantity:received,receivedTotalCost:cost/100};
  if(expected===0n){assert.throws(()=>weightedAverageReceiptCost(input),/below one cent/);rejected++;}
  else{
   const result=weightedAverageReceiptCost(input);
   assert.equal(Math.round(result.unitCost*100),Number(expected));
   assert.equal(Math.round(result.roundingDifference*100),Number(n*expected-total));
   assert.equal(result.quantity,q+received);
  }
  cases++;
 }
 assert.equal(cases,12400);assert.ok(rejected>0);
});
test('receipt refuses stock overflow, unknown existing cost and unrepresentable incoming cost',()=>{
 assert.throws(()=>weightedAverageReceiptCost({existingQuantity:2147483647,existingUnitCost:1,receivedBaseQuantity:1,receivedTotalCost:1}),/storage range/);
 assert.throws(()=>weightedAverageReceiptCost({existingQuantity:1,existingUnitCost:0,receivedBaseQuantity:1,receivedTotalCost:1}),/Verified existing/);
 assert.throws(()=>weightedAverageReceiptCost({existingQuantity:0,existingUnitCost:0,receivedBaseQuantity:3,receivedTotalCost:0.01}),/below one cent/);
 assert.throws(()=>allocateReceiptCost({landedTotal:10,orderedQuantity:3,previouslyReceived:2,receivingQuantity:2}),/quantities/);
});
test('inventory valuation uses canonical units and exact report cents without inventing costs',()=>{
 assert.deepEqual(inventoryLineValue(120,350),{issue:'',value:42000,cents:4200000n});
 assert.deepEqual(inventoryLineValue(93,350),{issue:'',value:32550,cents:3255000n});
 assert.equal(inventoryLineValue(3,1.13).cents,339n);
 assert.equal(inventoryLineValue(0,null).value,0);
 assert.equal(inventoryLineValue(0,Infinity).value,0);
 for(const [q,c] of [[1,null],[1,0],[1,-1],[1,1.135],[1,Infinity],[2147483648,1],[2147483647,9999999999.99]]){
  const row=inventoryLineValue(q,c);assert.equal(row.value,null);assert.ok(row.issue);
 }
 assert.equal(inventoryLineValue(100000,99999999.99).cents,999999999900000n);
});
test('receipt and valuation use guarded stock bounds and cent totals in source',()=>{
 assert.match(receiving,/previousQuantity\+stockIn>MAX_INVENTORY_QUANTITY/);
 assert.match(receiving,/total>MAX_INVENTORY_QUANTITY/);
 assert.match(receiving,/ROLLBACK/);
 assert.match(valuation,/if\(!issue\)knownCents\+=priced.cents/);
 assert.match(valuation,/if\(knownCents>MAX_REPORT_CENTS\)throw Error/);
 assert.match(valuation,/totalValue:flagged===0\?knownValue:null/);
 assert.match(panel,/const known=sumMoney\(filtered.map/);
});
