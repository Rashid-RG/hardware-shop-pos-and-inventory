// Use only temporary session tables. No application data or incident files.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {inspectRecoveryReconciliation} from '../scripts/writer-loss-reconciliation-summary.mjs';

test('guided reconciliation distinguishes unavailable, disabled, unmapped and different cash controls',async t=>{
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REF!=='refs/heads/codex/windows-erp-resume-test'||
    process.env.DATABASE_URL!=='postgresql://postgres:ci-test-only-password@127.0.0.1:5432/hardware_pos_ci')
  throw Error('TEST CI only');
 const client=new pg.Client({connectionString:process.env.DATABASE_URL,options:'-c search_path=pg_temp'});
 await client.connect();
 t.after(()=>client.end());
 const expected=(await client.query(`SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",
   (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()`)).rows[0];
 const check=async(state,hints,invoice="unavailable")=>{
  const ordinary=await inspectRecoveryReconciliation(client,expected);
  const {reviewHints,...guided}=await inspectRecoveryReconciliation(client,expected,true);
  assert.deepEqual(guided,ordinary);
  assert.equal(guided.consistentAcrossSections,true);
  assert.equal(guided.sections.financial,state);
  assert.deepEqual(reviewHints.financial,hints);
  assert.equal(reviewHints.recentInvoice,invoice);
  assert.equal(guided.accountingVerified,false);
  assert.equal(guided.startupAllowed,false);
  assert.equal(guided.recoveryAllowed,false);
 };
 await check('unavailable',undefined);
 await client.query(`
 CREATE TEMP TABLE customers(shop_id text,credit_balance numeric);
 CREATE TEMP TABLE ars_financial_accounts(shop_id text,id text,kind text);
 CREATE TEMP TABLE ars_financial_movements(shop_id text,account_id text,amount numeric);
 CREATE TEMP TABLE ars_gl_accounts(shop_id text,code text,kind text,active boolean);
 CREATE TEMP TABLE ars_gl_lines(shop_id text,account_code text,debit numeric,credit numeric);
 CREATE TEMP TABLE ars_gl_account_mappings(shop_id text,mapping_kind text,source_id text,account_code text);
 CREATE TEMP TABLE ars_gl_cutover(shop_id text,posting_enabled boolean)`);
 await check('no-coverage',undefined);
 await client.query("INSERT INTO customers VALUES('fixture',3000); INSERT INTO ars_gl_cutover VALUES('fixture',false)");
 await check('review-required',['posting-off']);
 await client.query("UPDATE ars_gl_cutover SET posting_enabled=true");
 await check('review-required',['mapping-missing']);
 await client.query(`
 INSERT INTO ars_gl_accounts VALUES ('fixture','100','Asset',false),('fixture','200','Liability',true);
 INSERT INTO ars_gl_account_mappings VALUES ('fixture','receivables','control','100'),('fixture','customerCredits','control','200')`);
 await check('review-required',['mapping-invalid']);
 await client.query("UPDATE ars_gl_accounts SET active=true");
 await check('review-required',['balance-difference']);
 await client.query("INSERT INTO ars_gl_lines VALUES('fixture','100',3000,0)");
 await check('selected-checks-match',undefined);
 // Every mutation below is confined to this session's fixtures.
 await client.query(`
 ALTER TABLE ars_financial_movements ADD COLUMN id text, ADD COLUMN source_id text, ADD COLUMN movement_kind text;
 CREATE TEMP TABLE sales_transactions(id text,shop_id text,total numeric,status text,payment_status text,payment_method text,refunded_at timestamptz,created_at timestamptz);
 CREATE TEMP TABLE ars_invoice_requests(id text,shop_id text,fingerprint text);
 `);
 const probe=async(sql,want)=>{
  await client.query(sql);
  const ordinary=await inspectRecoveryReconciliation(client,expected);
  const {reviewHints,...same}=await inspectRecoveryReconciliation(client,expected,true);
  assert.deepEqual(same,ordinary);
  assert.equal(same.recoveryAllowed,false);
  assert.equal(same.startupAllowed,false);
  assert.equal(reviewHints.recentInvoice,want);
  assert.doesNotMatch(JSON.stringify(reviewHints),/secret-id|secret-hash/);
 };
 await probe("INSERT INTO ars_financial_accounts VALUES ('fixture','drawer','Office Cash')",'empty');
 await probe("INSERT INTO sales_transactions VALUES ('secret-id','fixture',99.95,'Completed','PAID','Cash',NULL,'2026-12-22')",'request-missing');
 await probe("INSERT INTO ars_invoice_requests VALUES ('secret-id','other','secret-hash')",'request-missing');
 await probe("UPDATE ars_invoice_requests SET shop_id='fixture'",'payment-missing');
 await probe("INSERT INTO ars_financial_movements VALUES ('fixture','drawer',99.94,'invoice-in-secret-id','secret-id','Invoice Payment')",'payment-review');
 await probe("UPDATE ars_financial_movements SET amount=99.95",'linked');
 await probe("UPDATE sales_transactions SET payment_method='Bank Transfer'",'payment-review');
 await probe("UPDATE ars_financial_accounts SET kind='Bank'",'linked');
 await probe("UPDATE ars_financial_movements SET shop_id='other'",'payment-review');
 await probe("UPDATE ars_financial_movements SET shop_id='fixture'",'linked');
 await probe("INSERT INTO ars_financial_movements VALUES ('fixture','drawer',99.95,'duplicate','secret-id','Invoice Payment')",'payment-review');
 await probe("DELETE FROM ars_financial_movements WHERE id='duplicate'",'linked');
 await probe("INSERT INTO sales_transactions VALUES ('new','fixture',100,'Completed',NULL,'Credit',NULL,'2026-12-23')",'manual');
 await probe("UPDATE sales_transactions SET created_at='2026-12-22'",'ambiguous');
 await probe("UPDATE sales_transactions SET created_at='2026-12-21',shop_id='other' WHERE id='new'",'ambiguous');
 await probe("UPDATE sales_transactions SET shop_id='fixture'",'linked');
 await probe("UPDATE sales_transactions SET refunded_at='2026-12-23'",'manual');
 await probe("DROP TABLE pg_temp.ars_invoice_requests",'unavailable');
 assert.deepEqual((await client.query('SELECT * FROM customers')).rows,[{shop_id:'fixture',credit_balance:'3000'}]);
 // Authenticate only synthetic accounts in this isolated session.
 const {verifyOfflineRecoveryPair}=await import('../scripts/writer-loss-offline-auth.mjs');
 const {default:bcrypt}=await import('bcryptjs');
 const {randomUUID}=await import('node:crypto');
 const operator={email:'operator@example.invalid',password:randomUUID()};
 const reviewer={email:'reviewer@example.invalid',password:randomUUID()};
 await client.query('CREATE TEMP TABLE users(id text,email text,role text,password_hash text,updated_at timestamptz)');
 for(const account of [operator,reviewer]){
  await client.query("INSERT INTO pg_temp.users VALUES($1,$2,'Super Admin',$3,now())",[randomUUID(),account.email,await bcrypt.hash(account.password,10)]);
 }
 const verify=()=>verifyOfflineRecoveryPair(client,expected,{},operator,reviewer);
 const pair=await verify();
 assert.equal(pair.state,'distinct-admin-credentials-verified');
 assert.equal(pair.startupAllowed,false);
 assert.equal(pair.recoveryAllowed,false);
 assert.equal((await verifyOfflineRecoveryPair(client,expected,{},operator,operator)).credentialsVerified,false);
 await client.query("UPDATE pg_temp.users SET updated_at=updated_at+interval '1 second' WHERE email=$1",[reviewer.email]);
 const revised=await verify();
 assert.equal(revised.credentialsVerified,true);
 assert.notEqual(pair.reviewer.revisionDigest,revised.reviewer.revisionDigest);
 await client.query("UPDATE pg_temp.users SET role='Cashier' WHERE email=$1",[reviewer.email]);
 assert.equal((await verify()).credentialsVerified,false);

});

test('a matched automated snapshot cannot override an unresolved operator finding',async()=>{
 const {matchesProtectedObservation}=await import('../scripts/writer-loss-authenticated-handoff.mjs');
 const {canCompareFollowup,acceptableEvidence,describeApprovalBlockers,recoveryReviewCapabilities}=await import('../scripts/writer-loss-approval-workflow.mjs');
 const keys=['business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory'];
 const sections=Object.fromEntries(keys.map(k=>[k,'selected-checks-match']));
 const evidence={state:'evidence-matched',evidenceDigest:'a'.repeat(64),allSectionsAvailable:true,sections};
 const report={startupAllowed:false,recoveryAllowed:false,checks:{incidentRetained:true,databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},reconciliation:{consistentAcrossSections:true,sections:{...sections}}};
 assert.equal(acceptableEvidence(evidence,report),true);
 for(const category of ['previousSession','invoices','payments','inventory','accounting']){
  const open={...report,unresolvedFindings:[category]};
  assert.equal(acceptableEvidence(evidence,open),false);
  const result=describeApprovalBlockers(evidence,open);
  assert.equal(result.state,'approval-preflight-blocked');
  assert.equal(canCompareFollowup(result),true);
  assert.equal(canCompareFollowup({...result,startupAllowed:true}),false);
  for(const state of ['no-coverage','review-required','unavailable']){
   const changed={...open,reconciliation:{...open.reconciliation,sections:{...sections,financial:state}}};
   assert.equal(canCompareFollowup(describeApprovalBlockers(evidence,changed)),false);
  }
  const proof={state:'followup-rechecked',observationOnly:true,reviewDigest:'b'.repeat(64),recoveryAllowed:false,startupAllowed:false};
  const current={...report.reconciliation,allSectionsAvailable:true,recoveryAllowed:false};
  assert.equal(matchesProtectedObservation(proof,evidence,current,{followup:true}),true);
  assert.equal(matchesProtectedObservation(proof,evidence,current),false);
  assert.equal(matchesProtectedObservation(proof,evidence,current,{support:true}),false);
  assert.equal(matchesProtectedObservation(proof,evidence,{...current,sections:{...sections,inventory:'review-required'}},{followup:true}),false);
  assert.deepEqual(result.reasons,['operator-findings-unresolved']);
  assert.equal(result.startupAllowed,false);
  assert.equal(result.recoveryAllowed,false);
 }
 assert.equal(recoveryReviewCapabilities().dualAdminActivationAvailable,false);
 assert.equal(recoveryReviewCapabilities().supportActivationAvailable,false);
});
