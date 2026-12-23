import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectRecoveryReconciliation,reviewHintsFor,recentInvoiceSql} from '../scripts/writer-loss-reconciliation-summary.mjs';
import {controlComparisonSql} from '../scripts/writer-loss-financial-reconciliation.mjs';

const expected={database:'hardware_pos_ci',systemIdentifier:'1',databaseOid:'2'};
const blocked={startupAllowed:false,recoveryAllowed:false};
test('review hints distinguish setup limitations, stock data and differences without exposing records',()=>{
 const inventory={...blocked,state:'inventory-review-required',invalidProducts:2,shopsWithDifferences:1,shopsWithoutValidMapping:1,product:'private'};
 assert.deepEqual(reviewHintsFor('inventory',inventory),['product-data','valuation-difference','inventory-setup']);
 assert.deepEqual(reviewHintsFor('inventory',{...inventory,recoveryAllowed:true}),[]);
 assert.deepEqual(reviewHintsFor('inventory',{...inventory,state:'no-coverage'}),[]);
 assert.deepEqual(reviewHintsFor('payroll',{...blocked,state:'payroll-control-review-required',shopsWithExceptions:{salary:1,epf:2,secret:1}}),['salary','epf']);
 assert.deepEqual(reviewHintsFor('imports',{...blocked,state:'import-control-review-required',counts:{'evidence-review':1,'balance-difference':1}}),['balance-difference','import-documents']);
});

test('only the optional diagnostic view includes fixed hints from the same read-only snapshot',async()=>{
 const calls=[];
 const client={async query(sql){
  calls.push(sql);
  if(sql.includes('FROM pg_control_system()'))return {rows:[{database:'hardware_pos_ci',system_identifier:'1',database_oid:'2',read_only:true,snapshot:true}]};
  if(sql===controlComparisonSql)return {rows:['posting-disabled','unmapped','mapping-review','mismatch'].map(status=>({status,source:'private-shop',balance:987654}))};
  if(/^(BEGIN |SET LOCAL |SAVEPOINT |RELEASE SAVEPOINT |ROLLBACK)/.test(sql))return {};
  throw Error('Unrelated check unavailable');
 }};
 const original=await inspectRecoveryReconciliation(client,expected);
 assert.equal(original.sections.financial,'review-required');
 assert.equal('reviewHints' in original,false);
 assert.ok(!calls.includes(recentInvoiceSql));
 calls.length=0;
 const {reviewHints,...same}=await inspectRecoveryReconciliation(client,expected,true);
 assert.deepEqual(same,original);
 assert.equal(reviewHints.recentInvoice,'unavailable');
 assert.ok(calls.includes('ROLLBACK TO SAVEPOINT recovery_recent_invoice'));
 assert.equal(calls.filter(q=>q===recentInvoiceSql).length,1);
 assert.equal(same.recoveryAllowed,false);
 assert.equal(same.startupAllowed,false);
 assert.equal(same.accountingVerified,false);
 assert.deepEqual(reviewHints.financial,['balance-difference','posting-off','mapping-missing','mapping-invalid']);
 assert.doesNotMatch(JSON.stringify(reviewHints),/private-shop|987654/);
 assert.equal(calls[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 assert.equal(calls.at(-1),'ROLLBACK');
 assert.equal(calls.filter(q=>q===controlComparisonSql).length,1);
 const wrong=await inspectRecoveryReconciliation(client,{...expected,databaseOid:'3'},true);
 assert.equal(wrong.consistentAcrossSections,false);
 assert.equal('reviewHints' in wrong,false);
});

test('support copy is an explicit local action with no approval, database access or automatic transmission',()=>{
 const s=readFileSync(new URL('../scripts/show-windows-recovery-center.ps1',import.meta.url),'utf8');
 const block=s.slice(s.indexOf('function Get-ArsSupportSummary'),s.indexOf('function Get-ArsCashierSummary'));
 assert.equal((block.match(/Clipboard\]::SetText/g)||[]).length,1);
 assert.ok(block.includes('$copySummary.Add_Click({'));
 assert.ok(block.indexOf('$copySummary.Add_Click({')<block.indexOf('Clipboard]::SetText'));
 assert.match(block,/Clipboard\]::SetText\(\$script:supportSummary\)/);
 assert.doesNotMatch(block,/Start-Process|Invoke-WebRequest|Invoke-RestMethod|WriteAll|Set-Content|\.PerformClick|\.mjs|\.ShowDialog/);
});
