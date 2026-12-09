import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {localReceiptCost,weightedAverageReceiptCost} from '../backend/receiptCosting.ts';
const [receiving,journal,history,returns,server]=["backend/partialReceiving.ts","backend/receiptJournal.ts","backend/inventoryValuation.ts","backend/purchaseReturns.ts","server.ts"].map(path=>readFileSync(new URL('../'+path,import.meta.url),'utf8'));
test('local purchase-unit costs and split receipt totals reconcile to exact PO goods cents',()=>{
 let checked=0;
 for(let ordered=1;ordered<=40;ordered++)for(const unitCents of [1,13,113,35000,40000]){
  for(const factor of [1,6,12,24]){
   const full=localReceiptCost(unitCents/100,ordered);
   const first=Math.floor(ordered/2),second=ordered-first;
   assert.equal(Math.round(full*100),unitCents*ordered);
   if(first)assert.equal(Math.round(localReceiptCost(unitCents/100,first)*100)+Math.round(localReceiptCost(unitCents/100,second)*100),unitCents*ordered);
   assert.equal(ordered*factor,first*factor+second*factor);checked++;
  }
 }
 assert.equal(checked,800);
 assert.throws(()=>localReceiptCost(0,1),/Verified local/);
 assert.throws(()=>localReceiptCost(1.135,1),/Invalid inventory cost/);
});
test('local receipt carrying-value change and return variance reconcile independently',()=>{
 // Start 120 pieces at Rs 350; receive 5 boxes of 12 costing Rs 4800 each.
 const cost=localReceiptCost(4800,5);
 const r=weightedAverageReceiptCost({existingQuantity:120,existingUnitCost:350,receivedBaseQuantity:60,receivedTotalCost:cost});
 assert.deepEqual(r,{quantity:180,unitCost:366.67,receivedTotalCost:24000,roundingDifference:0.6});
 const before=4200000n,after=BigInt(r.quantity)*36667n,goods=2400000n;
 assert.equal(after-before-goods,60n);
 // Return one box: inventory credit at current carrying cost, supplier credit at PO rate.
 const stockOut=12n*36667n,supplierCredit=480000n;
 assert.equal(stockOut,440004n);
 assert.equal(supplierCredit-stockOut,39996n);
 assert.equal(after-stockOut,168n*36667n);
});
test('local receipts, import distinction, history and return cost all share transaction boundaries',()=>{
 assert.match(receiving,/ALTER TABLE ars_receipt_cost_entries ALTER COLUMN approval_id DROP NOT NULL/);
 assert.match(receiving,/if\(!approval&&\(await client.query\('SELECT 1 FROM ars_import_shipments/);
 assert.match(receiving,/receivedCost=localReceiptCost\(Number\(row.cost_price\),line.quantity\)/);
 assert.match(receiving,/const costing=weightedAverageReceiptCost/);
 assert.match(receiving,/approval\?\.id\?\?null,previousQuantity/);
 assert.match(receiving,/await postReceiptBatch\(client,shopId,batchId\);\s*await client.query\('COMMIT'\)/);
 assert.match(receiving,/await client.query\('ROLLBACK'\)/);
 assert.match(journal,/row.approval_id===null&&amount!==cost/);
 assert.match(journal,/after\*moneyCents\(row.new_unit_cost\)-before\*moneyCents\(row.previous_unit_cost\)-amount!==signed\(row.rounding\)/);
 assert.match(journal,/if\(!config\?\.posting_enabled\)return \{posted:false\}/);
 assert.match(history,/LEFT JOIN ars_landed_cost_approvals/);
 assert.match(returns,/if\(!validStoredMoney\(unitCost\)\|\|unitCost<=0\)throw Error/);
 assert.match(returns,/moneyCents\(unitCost.toFixed\(2\)\)\*BigInt\(qty\)/);
 const shipment=server.slice(server.indexOf("app.post('/api/ars/import-shipments',"),server.indexOf('// Legacy all-at-once receipt'));
 assert.match(shipment,/SELECT status FROM purchase_orders WHERE id=\$1 AND shop_id=\$2 FOR UPDATE/);
 assert.match(shipment,/await client.query\('COMMIT'\)/);
});
