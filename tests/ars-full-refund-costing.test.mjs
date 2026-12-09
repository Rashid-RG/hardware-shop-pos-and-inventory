import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {weightedSalesReturnCost}=await tsImport('../backend/salesReturnCosting.ts',import.meta.url);
const {buildFullRefundRoundingLines}=await tsImport('../backend/purchaseJournal.ts',import.meta.url);
const {moneyCents,validateJournal}=await tsImport('../backend/generalLedger.ts',import.meta.url);

test('full refund costing uses original selling-unit cost for Box and Piece quantities',()=>{
 const box=weightedSalesReturnCost({existingQuantity:90,existingUnitCost:120,returnedBaseQuantity:10,originalCost:100000n});
 assert.equal(box.newUnitCost,118);assert.equal(box.inventoryIncrease,100000n);
 const piece=weightedSalesReturnCost({existingQuantity:box.newQuantity,existingUnitCost:box.newUnitCost,returnedBaseQuantity:1,originalCost:10000n});
 assert.equal(piece.newQuantity,101);
 assert.equal(piece.inventoryIncrease,BigInt(Math.round(piece.newUnitCost*100))*101n-1180000n);
 assert.equal(box.inventoryIncrease+piece.inventoryIncrease,110000n+box.rounding+piece.rounding);
});
test('full refund adjustment preserves original reversal and balances both rounding signs',()=>{
 let cases=0;
 for(let value=-1000;value<=1000;value++){
  const rounding=BigInt(value),lines=buildFullRefundRoundingLines(rounding,'1200','5200');
  if(!value){assert.deepEqual(lines,[]);continue;}
  validateJournal(lines);
  const net=l=>moneyCents(l.debit)-moneyCents(l.credit);
  assert.equal(net(lines[0]),rounding);assert.equal(net(lines[1]),-rounding);
  cases++;
 }
 assert.equal(cases,2000);
 assert.throws(()=>buildFullRefundRoundingLines(1n,'1200','1200'),/Distinct/);
});
test('weighted return plus separate rounding reconciles total inventory change',()=>{
 let cases=0;
 for(let q=0;q<=20;q++)for(let n=1;n<=10;n++)for(const old of [100,999,12000])for(const saved of [101,1000,12001]){
  const original=BigInt(n*saved);
  const cost=weightedSalesReturnCost({existingQuantity:q,existingUnitCost:old/100,returnedBaseQuantity:n,originalCost:original});
  const delta=BigInt(Math.round(cost.newUnitCost*100))*BigInt(q+n)-BigInt(q*old);
  const adjustment=buildFullRefundRoundingLines(cost.rounding,'1200','5200');
  const extra=adjustment.length?moneyCents(adjustment[0].debit)-moneyCents(adjustment[0].credit):0n;
  assert.equal(original+extra,delta);cases++;
 }
 assert.equal(cases,1890);
});
test('full refund transaction preserves historical conversion and rollback',()=>{
 const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const db=read('backend/db.ts'),journal=read('backend/purchaseJournal.ts');
 const s=db.slice(db.indexOf('export const refundTransaction'),db.indexOf('export async function allocateTradeDocumentNumber'));
 assert.match(s,/useWeightedCost=!!cutover\?\.posting_enabled\|\|tx\.wholesale_meta\?\.lineMathVersion===1/);
 assert.match(s,/getLegacyReturnFactor\(client,shopId,item.product_id,item.id\)/);
 assert.match(s,/originalCost:moneyCents\(savedCost.toFixed\(2\)\)\*BigInt\(quantity\)/);
 assert.match(s,/refund_costing_snapshot/);
 assert.match(db,/ADD COLUMN IF NOT EXISTS refund_costing_snapshot JSONB/);
 assert.match(s,/postSaleRefund\(client,shopId,txId,cashierName,reason,useWeightedCost\?/);
 assert.match(s,/ROLLBACK/);
 assert.match(s,/assertNoPriorPartialSalesReturn/);
 assert.match(journal,/net\(inventory\)!==-costing.originalCost/);
 assert.match(journal,/sourceKind:'SaleRefundInventoryRounding'/);
 assert.ok(journal.indexOf('const reversal=await reverseJournal')<journal.indexOf('if(adjustment.length)await postJournal'));
});
