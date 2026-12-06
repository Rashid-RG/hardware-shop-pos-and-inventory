import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tsImport} from 'tsx/esm/api';
const {summarizeReturnAwareProfit}=await tsImport('../backend/financialAccounts.ts',import.meta.url);
const base={fromDate:'2026-12-01',toDate:'2026-12-31',sales:1000,refunds:100,invoiceCost:540,expenses:50,capitalizedImportExpenses:0,missing:0,affected:0,undatedRefunds:0,partialReturns:200,partialReturnCost:120,returnReviewCount:0};
test('partial returns reverse posted net revenue and original cost without treating collection refunds as sales',()=>{
 const r=summarizeReturnAwareProfit(base);
 assert.equal(r.netSales,700);assert.equal(r.knownCost,420);assert.equal(r.grossProfit,280);assert.equal(r.operatingEstimate,230);
 assert.equal(summarizeReturnAwareProfit({...base,sales:0,refunds:0,invoiceCost:0}).grossProfit,-80);
});
test('unreconciled partial returns or missing original costs withhold profit',()=>{
 for(const change of [{returnReviewCount:1},{undatedRefunds:1},{missing:1}]){
  const r=summarizeReturnAwareProfit({...base,...change});assert.equal(r.complete,false);assert.equal(r.grossProfit,null);assert.equal(r.operatingEstimate,null);
 }
 assert.throws(()=>summarizeReturnAwareProfit({...base,partialReturnCost:NaN}),/reconciliation/);
});
test('report requires scoped posted return and original journals, line totals and no duplicate full refund',()=>{
 const source=readFileSync(new URL('../backend/financialAccounts.ts',import.meta.url),'utf8');
 assert.match(source,/WHERE r\.shop_id=\$1 AND r\.return_date<=\$3::date/);
 assert.match(source,/invoice_status='Completed'/);
 assert.match(source,/line_revenue=net_revenue AND line_tax=tax AND line_cost=inventory_cost/);
 assert.match(source,/cumulative_cost<=original_cost/);
 assert.match(source,/return_date >= \$2::date/);
});
