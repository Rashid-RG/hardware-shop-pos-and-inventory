import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('ledger integrity warning is visible and exported without implying certification',()=>{
 const s=read('src/components/LedgerReportsPanel.tsx');
 assert.match(s,/statements.integrity\?\.balanced===false&&<div role="alert"/);
 assert.match(s,/Ledger reconciliation required/);
 assert.match(s,/Withheld — ledger integrity requires reconciliation/);
 assert.match(s,/operational reconciliation is still unverified/);
 assert.match(s,/REVIEW REQUIRED — ledger integrity failed/);
 assert.match(s,/summary:\[\.\.\.summary\(statements.trialBalance\),\.\.\.integritySummary/);
 assert.match(s,/\.\.\.integritySummary.map\(s=>\[s.label,s.value\]\)/);
 assert.match(s,/rows:statements.accounts.map/);
});
test('supplier return credits and refunds appear in both export scopes and tables',()=>{
 const s=read('src/components/SupplierPayablePanel.tsx');
 assert.match(s,/return_credit:number;return_refunded:number/);
 assert.match(s,/moneyColumns:\[5,6,7,8,9\],rows:orders.map/);
 assert.match(s,/moneyColumns:\[5,6,7,8,9\],rows:\[\.\.\.statementOrders.map/);
 assert.equal((s.match(/amountOrReview\(o.return_credit\),amountOrReview\(o.return_refunded\)/g)||[]).length,2);
 assert.equal((s.match(/Number.isFinite\(o.return_credit\)\?money\(o.return_credit\):'Review'/g)||[]).length,2);
 assert.equal((s.match(/Number.isFinite\(o.return_refunded\)\?money\(o.return_refunded\):'Review'/g)||[]).length,2);
 assert.equal((s.match(/o.bucket==='Review'\|\|o.outstanding===null\?'Review':money\(o.outstanding\)/g)||[]).length,2);
 assert.match(s,/p.paid,'','','','Not netted against estimated payable'/);
 assert.match(s,/min-w-\[1050px\]/);
});
test('unreconciled customer balances show review in UI and export, including overall review counts',()=>{
 const s=read('src/components/ReceivableAgingPanel.tsx');
 assert.match(s,/n===3&&i.bucket==='Review'\?'Review':money\(v\)/);
 assert.match(s,/i.bucket==='Review'\?'Review':i.outstanding/);
 assert.match(s,/review\?' \| REVIEW REQUIRED'/);
 assert.match(s,/Invoice records requiring review/);
 assert.match(s,/Customer ledgers requiring review/);
 assert.match(s,/Outstanding totals are provisional/);
});
test('payroll report and PDF label earned employer cost separately from legacy snapshots',()=>{
 const r=read('src/components/MonthlyPayrollReportPanel.tsx'),p=read('src/components/PayrollPreparationPanel.tsx'),pdf=read('backend/monthlyPayrollPdf.ts');
 assert.match(r,/employerCost:'Earned employer cost'/);
 assert.match(r,/Earned employer cost excludes unpaid leave and includes employer contributions/);
 assert.match(r,/metrics.map\(k=>labels\[k\]/);
 assert.match(pdf,/\['employerCost','Earned employer cost'\]/);
 assert.match(p,/Pre-leave employer cost \(snapshot\): Rs\. \{money\(preview.result.employerCost\)\}/);
 assert.match(p,/Pre-leave employer cost \(snapshot\): Rs\. \{money\(dialog.employer_cost\|\|0\)\}/);
});
