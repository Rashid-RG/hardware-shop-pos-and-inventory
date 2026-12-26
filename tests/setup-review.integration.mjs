import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {waitForInstalledRelease} from '../scripts/verify-installed-release-readiness.mjs';
import {inspectRecoveryReconciliation} from '../scripts/writer-loss-reconciliation-summary.mjs';
import {setupProfile} from '../scripts/writer-loss-setup-review.mjs';
import {matchesReviewDecision} from '../scripts/writer-loss-review-decision.mjs';
import {summarizeEvidence} from '../scripts/writer-loss-reconciliation-evidence.mjs';
import {acceptableEvidence,describeApprovalBlockers,recoveryReviewCapabilities} from '../scripts/writer-loss-approval-workflow.mjs';
import {matchesProtectedObservation} from '../scripts/writer-loss-authenticated-handoff.mjs';
import {writerLossClosureEnabled,interruptedOperationalReleaseEnabled,interruptedReadinessLaunchEnabled} from '../scripts/writer-loss-closure-policy.mjs';

const url='postgresql://postgres@127.0.0.1:55438/hardware_pos_ci';
async function createSchema(){
 const root=mkdtempSync(join(process.env.RUNNER_TEMP,'setup-ci-'));
 const child=spawn(process.execPath,['dist/server.cjs'],{stdio:'inherit',env:{
  SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,SystemDrive:process.env.SystemDrive,
  PATH:join(process.env.SystemRoot,'System32'),TEMP:root,TMP:root,HOME:root,USERPROFILE:root,
  LOCALAPPDATA:root,APPDATA:root,NODE_ENV:'production',DATABASE_URL:url,PORT:'30123',
  ARS_LISTEN_HOST:'127.0.0.1',JWT_SECRET:randomBytes(32).toString('hex')
 }});
 const exit=once(child,'exit');
 try{
  const {version}=JSON.parse(readFileSync('package.json'));
  await waitForInstalledRelease(version,child.pid,{port:30123,assertActive:()=>assert.equal(child.exitCode,null)});
 }finally{if(child.exitCode===null)child.kill();await exit;}
}

test('starting inventory review on the compiled Windows schema',async t=>{
 assert.equal(process.platform,'win32');
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
 assert.equal(process.env.ARS_WAKE_ISOLATED_PG,'1');
 assert.equal(process.env.DATABASE_URL,url);
 const db=new pg.Client({connectionString:url});
 await db.connect();
 try{
  const [id]=(await db.query(`SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",
   (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()`)).rows;
  assert.equal(id.database,'hardware_pos_ci');
  assert.match(id.systemIdentifier,/^\d+$/);
  assert.equal(id.systemIdentifier,process.env.REVIEW_CLUSTER);
  assert.equal((await db.query("SELECT FROM pg_tables WHERE schemaname='public'")).rowCount,0);
  await createSchema();
  await db.query(`
   INSERT INTO customers(id,shop_id,name,credit_balance) VALUES('buyer','shop-main','Fixture buyer',0);
   INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,warranty,description)
    VALUES('item','shop-main','Item','SKU','Fixture','Category',10,12,9,'None','Fixture');
   INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name)
    VALUES('initial-stock-item','shop-main',now(),'item','Item','Stock In',9,'Initial Product Registration Intake','Fixture');
  `);
  const inspect=()=>inspectRecoveryReconciliation(db,id,true);
  const current=await inspect();
  assert.equal(setupProfile(current.sections),true,JSON.stringify(current));
  assert.equal(current.reviewHints.recentInvoice,'empty');
  assert.deepEqual((await inspectRecoveryReconciliation(db,id)).sections,current.sections);
  assert.equal(current.startupAllowed||current.recoveryAllowed||current.accountingVerified,false);
  const checks={incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,
   evidenceIntegrityMatched:true,restoreReceiptMatched:true};
  const r={checks,reconciliation:current,startupAllowed:false,recoveryAllowed:false};
  const e={...summarizeEvidence(r),state:'evidence-matched',evidenceDigest:'a'.repeat(64)};
  const review={state:'credential-bound-review-matched',reviewDigest:'b'.repeat(64),recoveryAllowed:false};
  assert.equal(acceptableEvidence(e,r),true);
  assert.equal(matchesProtectedObservation(review,e,current),true);
  assert.equal(describeApprovalBlockers(e,r).startupAllowed,false);
  for(const key of Object.keys(checks))assert.equal(acceptableEvidence(e,{...r,checks:{...checks,[key]:false}}),false);
  assert.equal(acceptableEvidence(e,{...r,unresolvedFindings:['inventory']}),false);
  const a={schema:1,kind:'recovery-review-decision',evidenceDigest:e.evidenceDigest,
   reviewer:'fixture reviewer',reference:'fixture',decision:'Review accepted',recordedAt:new Date().toISOString(),
   attestationOnly:true,startupAllowed:false,recoveryAllowed:false,accountingVerified:false,
   continuousExclusionVerified:false,reviewerIdentityVerified:false,independenceVerified:false};
  assert.equal(matchesReviewDecision(a,e),true);
  for(const k of Object.keys(current.sections)){
   const sections={...current.sections,[k]:'no-coverage'};
   assert.equal(matchesReviewDecision(a,{...e,sections}),false);
   assert.equal(matchesProtectedObservation(review,e,{...current,sections}),false);
   assert.throws(()=>summarizeEvidence({...r,reconciliation:{...current,sections}}));
  }
  for(const gate of [writerLossClosureEnabled,interruptedOperationalReleaseEnabled,interruptedReadinessLaunchEnabled,
   recoveryReviewCapabilities().dualAdminActivationAvailable,recoveryReviewCapabilities().supportActivationAvailable])assert.equal(gate,false);
  assert.equal(setupProfile((await inspectRecoveryReconciliation(db,{...id,databaseOid:'0'})).sections),false);
  const cases=[
   ['balance','UPDATE customers SET credit_balance=1','UPDATE customers SET credit_balance=0'],
   ['past sale','UPDATE customers SET purchase_count=1','UPDATE customers SET purchase_count=0'],
   ['loyalty','UPDATE customers SET loyalty_balance=5','UPDATE customers SET loyalty_balance=0'],
   ['other shop',"UPDATE customers SET shop_id='other'","UPDATE customers SET shop_id='shop-main'"],
   ['invalid cost','UPDATE products SET cost_price=0','UPDATE products SET cost_price=10'],
   ['quantity','UPDATE products SET quantity=8','UPDATE products SET quantity=9'],
   ['stock adjustment',"UPDATE stock_logs SET reason='Adjustment'","UPDATE stock_logs SET reason='Initial Product Registration Intake'"],
   ['linked intake',"UPDATE stock_logs SET reference_id='doc'","UPDATE stock_logs SET reference_id=NULL"],
   ['payment',`INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method)
    VALUES('pay','shop-main','buyer','Fixture',2,current_date,'Cash')`,"DELETE FROM customer_credit_payments WHERE id='pay'"],
   ['sale',`INSERT INTO sales_transactions(id,shop_id,invoice_number,date,customer_name,cashier_name,subtotal,tax,total,payment_method)
    VALUES('sale','shop-main','INV',now(),'Fixture','Clerk',12,0,12,'Cash')`,"DELETE FROM sales_transactions WHERE id='sale'"],
   ['missing relation','ALTER TABLE ars_invoice_counter RENAME TO missing_counter','ALTER TABLE missing_counter RENAME TO ars_invoice_counter']
  ];
  for(const [name,apply,undo] of cases)await t.test(name,async()=>{
   await db.query(apply);
   try{
    const result=await inspect();
    assert.equal(setupProfile(result.sections),false);
    assert.equal(matchesProtectedObservation(review,e,result),false);
    assert.equal(result.recoveryAllowed,false);
    if(name==='missing relation')assert.equal(result.consistentAcrossSections,true);
   }finally{await db.query(undo);}
   assert.equal(setupProfile((await inspect()).sections),true);
  });
 }finally{await db.end();}
});
