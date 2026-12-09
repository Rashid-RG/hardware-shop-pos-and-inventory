import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["src/components/AccountingReportLayout.tsx","src/components/LedgerReportsPanel.tsx","src/components/FinancialProfitPanel.tsx","src/components/FinancialCashFlowPanel.tsx","src/components/FinancialPositionPanel.tsx","src/components/FinancialStatementPanel.tsx","src/components/InventoryValuationPanel.tsx","backend/financialAccounts.ts"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const [layout,ledger,profit,cash,position,statement,inventory,backend]=Object.values(files);
test('advanced reports use shared headers and retain export access and accounting limitations',()=>{
 for(const source of [ledger,profit,cash,position,statement,inventory]){
  assert.match(source,/<AccountingReportHeader/);
  assert.match(source,/<ReportExportMenu/);
 }
 assert.match(layout,/<dl className=/);
 assert.match(layout,/tabular-nums/);
 assert.match(layout,/break-words/);
 assert.match(ledger,/Provisional ledger only/);
 assert.match(profit,/Profit is withheld until historical costs and refund\/return records reconcile/);
 assert.match(position,/Missing register balances are not assumed to be zero/);
 assert.match(statement,/Exports contain only the displayed page/);
 assert.match(inventory,/Incomplete valuation/);
});
test('profit and valuation metric presentation does not substitute zero for unavailable amounts',()=>{
 assert.match(profit,/value:data.returnReviewCount\|\|data.undatedRefunds\?unavailable:data.netSales/);
 assert.match(profit,/value:data.grossProfit\?\?unavailable/);
 assert.match(profit,/value:data.operatingEstimate\?\?unavailable/);
 assert.match(profit,/items=\{lines.filter/);
 assert.match(inventory,/data.totalValue===null\?"Unavailable — review costs"/);
 assert.match(position,/n===null\?'Not established'/);
});
test('cash flow scope changes immediately gate earlier report data and reject mismatched periods',()=>{
 assert.match(cash,/const scope=JSON.stringify\(\[authToken,shopId,from,to,rev\]\),data=valid&&loaded\?\.scope===scope\?loaded.data:null/);
 assert.match(cash,/d.fromDate!==from\|\|d.toDate!==to\|\|!Array.isArray\(d.groups\)/);
 assert.match(cash,/setLoaded\(\{scope,data:d\}\)/);
 assert.match(backend,/fromDate,\s*toDate/);
 const visible=new Function('valid','loaded','scope','return valid&&loaded?.scope===scope?loaded.data:null');
 const payload={opening:100,closing:150};
 assert.equal(visible(true,{scope:'previous',data:payload},'new'),null);
 assert.equal(visible(false,{scope:'new',data:payload},'new'),null);
 assert.equal(visible(true,{scope:'new',data:payload},'new'),payload);
 assert.match(cash,/rows:data.groups.map\(g=>\[g.kind,g.inflow,g.outflow,g.inflow-g.outflow,g.count\]\)/);
});
test('ledger and statement preserve export scope and inventory history remains read only',()=>{
 assert.match(ledger,/rows:statements.accounts.map/);
 assert.match(ledger,/rows:activity.rows.flatMap/);
 assert.match(ledger,/Exports include all accounts, not only search results/);
 assert.match(statement,/Exports contain only the displayed page/);
 assert.match(inventory,/<AccountingEditorModal title="Receipt cost history"/);
 assert.match(inventory,/Recorded weighted-average local and approved import receipt history/);
 assert.match(inventory,/Older receipts without cost records, manual cost changes and sales returns are not included/);
 assert.match(inventory,/h.shipment_id\?'Shipment '\+h.shipment_id:'Local purchase'/);
 assert.doesNotMatch(inventory,/method:\s*['"]POST/);
});
