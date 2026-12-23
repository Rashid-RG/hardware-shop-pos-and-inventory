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

import {retainedReviewHint} from '../scripts/writer-loss-inspection.mjs';
test('saved incident can resume only an absent step, never replace conflicting evidence',()=>{
 const denied={startupAllowed:false,recoveryAllowed:false};
 const report={...denied,reviewEntry:'retained',checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true}};
 const decision={...denied,state:'approval-preflight-blocked'};
 const args={report,decision,receipt:'restore-receipt-matched',request:'request-missing',evidence:{state:'evidence-missing'}};
 const check=(change,want)=>assert.equal(retainedReviewHint({...args,...change}),want);
 check({},'resume-request');
 check({request:'request-matched'},'resume-snapshot');
 check({request:'request-invalid-or-stale'},'request-conflict');
 check({evidence:{state:'evidence-invalid-or-stale'}},'snapshot-conflict');
 check({receipt:'restore-receipt-invalid'},'receipt-conflict');
 check({report:{...report,reviewEntry:'new'}},'check-failed');
 check({decision:{...decision,recoveryAllowed:true}},'check-failed');
 report.checks.restoreReceiptMatched=false;
 check({receipt:'restore-receipt-missing'},'resume-receipt');
 check({receipt:'restore-receipt-missing',request:'request-matched'},'receipt-conflict');
 report.checks.noDatabaseActivityObserved=false;
 check({receipt:'restore-receipt-missing'},'check-failed');
});

test('Dell-like gaps, changed evidence and disabled closure remain distinct without granting recovery',()=>{
 const denied={startupAllowed:false,recoveryAllowed:false};
 const sections={business:'selected-checks-match',financial:'review-required',stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage',inventory:'review-required'};
 const report={...denied,reviewEntry:'retained',checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true,sections}};
 const decision={...denied,state:'approval-preflight-blocked'};
 const evidence={state:'evidence-matched',sections:{...sections}};
 const args={report,decision,receipt:'restore-receipt-matched',evidence,closureEnabled:false};
 assert.equal(retainedReviewHint(args),'checks-open');
 for(const k of Object.keys(sections))sections[k]='selected-checks-match';
 assert.equal(retainedReviewHint(args),'snapshot-changed');
 evidence.sections={...sections};
 decision.state='approval-preflight-matched';
 assert.equal(retainedReviewHint(args),'closure-disabled');
 assert.equal(retainedReviewHint({...args,closureEnabled:'true'}),'closure-disabled');
 assert.equal(retainedReviewHint({...args,closureEnabled:true}),'review-only');
 assert.deepEqual(decision,{...denied,state:'approval-preflight-matched'});
});

import {mkdtemp,realpath,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {inspectWriterLoss} from '../scripts/writer-loss-inspection.mjs';
import {recordWriterLossReview} from '../scripts/writer-loss-review.mjs';
import {verifyWriterLossArtifacts,operatorFindingsBlocked,findingFollowupScope,retainFindingFollowup,findingFollowupStatus} from '../scripts/writer-loss-artifacts.mjs';

for(const reason of ['writer-lease-lost','interrupted-write']){
 test('verified incident files preserve negative operator answers without disclosing notes: '+reason,async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'ars-review-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const marker=join(root,'.ars-writer-loss.json');
  const original=JSON.stringify({schema:1,reason,reconciliationRequired:true,pid:process.pid,recordedAt:new Date().toISOString()});
  await writeFile(marker,original);
  const {incidentDigest}=await inspectWriterLoss(root);
  const dir=join(root,'writer-loss-evidence',incidentDigest);
  await mkdir(dir,{recursive:true});
  const hashes={};
  const notes={
   previousSession:'Last session settled - Unable to verify | Record private-fixture',
   invoices:'Last invoices - Matches | Record private-fixture | Note - Difference found | Record historic',
   payments:'Payments and balances - Difference found | Record private-fixture',
   inventory:'Stock changes - Matches | Record private-fixture',
   accounting:'Accounting entries - Unable to verify | Record private-fixture'
  };
  for(const category of ['databaseIdentity','recoverableBackup',...Object.keys(notes)]){
   const data=JSON.stringify({schema:1,incidentDigest,category,operatorFinding:notes[category]});
   await writeFile(join(dir,category+'.json'),data);
   hashes[category]=createHash('sha256').update(data).digest('hex');
  }
  await recordWriterLossReview(root,hashes,'RECORD INCIDENT REVIEW');
  const result=await verifyWriterLossArtifacts(root);
  assert.equal(result.state,'artifact-integrity-matched');
  assert.deepEqual(result.unresolvedFindings,['previousSession','payments','accounting']);
  assert.equal(operatorFindingsBlocked(result),true);
  assert.equal(result.recoveryAllowed,false);
  assert.equal(result.startupAllowed,false);
  assert.doesNotMatch(JSON.stringify(result),/private-fixture|historic/);
  const sections={business:'selected-checks-match',financial:'review-required',stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage',inventory:'review-required'};
  const report={...result,reviewEntry:'retained',reviewIncident:incidentDigest,checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true,sections}};
  const evidence={state:'evidence-matched',evidenceDigest:'e'.repeat(64),sections:{...sections}};
  const scope=findingFollowupScope(report,evidence);
  assert.deepEqual(scope.topics,result.unresolvedFindings);
  assert.equal(findingFollowupScope({...report,reviewEntry:'new'},evidence),null);
  assert.equal(findingFollowupScope(report,{...evidence,sections:{...sections,financial:'no-coverage'}}),null);
  assert.equal(findingFollowupScope({...report,checks:{...report.checks,restoreReceiptMatched:false}},evidence),null);
  const pair={state:'distinct-admin-credentials-verified',credentialsVerified:true,distinctAccountsVerified:true,startupAllowed:false,recoveryAllowed:false,
   operator:{id:'private-operator',revisionDigest:'a'.repeat(64)},reviewer:{id:'private-reviewer',revisionDigest:'b'.repeat(64)}};
  const save=(binding=scope,accounts=pair)=>retainFindingFollowup(root,binding,accounts,'private-reference');
  await assert.rejects(save(scope,{...pair,reviewer:{...pair.reviewer,id:pair.operator.id}}));
  await assert.rejects(save({...scope,topics:['payments']}));
  await assert.rejects(save({...scope,incidentDigest:'d'.repeat(64)}));
  assert.equal(await findingFollowupStatus(root,scope),'missing');
  const attempts=await Promise.allSettled([save(),save()]);
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(await findingFollowupStatus(root,scope),'recorded');
  assert.equal(await findingFollowupStatus(root,{...scope,evidenceDigest:'d'.repeat(64)}),'conflict');
  const receipt=join(dir,'operator-followup.json');
  const saved=await readFile(receipt,'utf8');
  assert.doesNotMatch(saved,/private-|password/);
  assert.equal(JSON.parse(saved).recoveryAllowed,false);
  await assert.rejects(save());
  assert.equal(await readFile(receipt,'utf8'),saved);
  assert.deepEqual(await verifyWriterLossArtifacts(root),result);
  await writeFile(receipt,'{}');
  assert.equal(await findingFollowupStatus(root,scope),'conflict');
  await assert.rejects(save());
  await writeFile(join(dir,'payments.json'),'{}');
  const changed=await verifyWriterLossArtifacts(root);
  assert.equal(changed.state,'artifact-mismatch');
  assert.equal(changed.unresolvedFindings,undefined);
  assert.equal(await readFile(marker,'utf8'),original);
 });
}
