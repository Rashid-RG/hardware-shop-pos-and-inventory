import {tsImport} from 'tsx/esm/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {planAdvanceAllocation,assertCustomerAdvanceEvidence}=await tsImport('../backend/customerAdvances.ts',import.meta.url);
const {ledgerStatementIntegrity}=await tsImport('../backend/ledgerReports.ts',import.meta.url);
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('advance allocation preserves liability and receivable balances independently',()=>{
 let cases=0;
 for(let a=0;a<=40;a++)for(let d=0;d<=40;d++)for(let n=1;n<=Math.min(a,d);n++){
  const p=planAdvanceAllocation(BigInt(n),BigInt(a),BigInt(d));
  assert.equal(p.advanceRemaining+BigInt(n),BigInt(a));
  assert.equal(p.invoiceRemaining+BigInt(n),BigInt(d));cases++;
 }
 assert.equal(cases,22140);
 for(const v of [[0n,1n,1n],[2n,1n,2n],[2n,2n,1n]])assert.throws(()=>planAdvanceAllocation(...v),/Allocation exceeds/);
});
test('customer advance evidence check rejects reversed or inconsistent receipts and allocations',async()=>{
 let count=0;const calls=[];
 const c={query:async(sql,args)=>{calls.push({sql,args});return {rowCount:count};}};
 await assertCustomerAdvanceEvidence(c,'shop','advance','2100','1200');
 assert.deepEqual(calls[0].args,['shop','advance','2100','1200']);
 assert.match(calls[0].sql,/j.source_kind='CustomerAdvanceReceipt'/);
 assert.match(calls[0].sql,/j.source_kind='CustomerAdvanceAllocation'/);
 assert.match(calls[0].sql,/v.source_kind='Reversal'/);
 assert.match(calls[0].sql,/l.account_code=\$3\)=a.amount/);
 assert.match(calls[0].sql,/l.account_code=\$4\)=x.amount/);
 assert.match(calls[0].sql,/p.payment_method='Advance Allocation'/);
 assert.match(calls[0].sql,/m.amount=a.amount AND m.effective_date=a.posting_date/);
 count=1;
 await assert.rejects(assertCustomerAdvanceEvidence(c,'shop','advance','2100','1200'),/evidence requires reconciliation/);
});
test('ledger integrity checks all three accounting equalities in integer cents',()=>{
 let cases=0;
 for(let l=0;l<=20;l++)for(let e=0;e<=20;e++)for(let p=-10;p<=10;p++){
  const liabilities=BigInt(l),equity=BigInt(e),profit=BigInt(p),assets=liabilities+equity+profit;
  const input={debit:100n,credit:100n,trialDebit:80n,trialCredit:80n,assets,liabilities,equity,profit};
  assert.equal(ledgerStatementIntegrity(input).balanced,true);
  for(const field of ['credit','trialCredit','assets'])assert.equal(ledgerStatementIntegrity({...input,[field]:input[field]+1n}).balanced,false);
  cases++;
 }
 assert.equal(cases,9261);
});
test('advance evidence is required before allocation and ledger integrity gates statements',()=>{
 const a=read('backend/customerAdvances.ts'),r=read('backend/ledgerReports.ts');
 const apply=a.slice(a.indexOf('export async function applyCustomerAdvance'));
 assert.ok(apply.indexOf('await assertCustomerAdvanceEvidence')<apply.indexOf('await postJournal'));
 assert.match(apply,/source_kind='Sale' AND j.source_id=\$2 AND NOT EXISTS/);
 assert.ok(!apply.includes('INSERT INTO ars_financial_movements'));
 assert.match(r,/counts.openings==='1'&&integrity.balanced/);
 assert.match(r,/profitAndLoss:available\?/);
 assert.match(r,/balanceSheet:available\?/);
 assert.match(r,/operationallyReconciled:false,complete:false/);
});
