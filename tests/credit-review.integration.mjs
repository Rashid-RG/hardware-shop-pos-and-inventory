import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {matchesReviewDecision} from '../scripts/writer-loss-review-decision.mjs';
import {summarizeEvidence} from '../scripts/writer-loss-reconciliation-evidence.mjs';
import {readFileSync} from 'node:fs';
import {creditSql,reviewCredit,creditProfile,reviewSectionMatches} from '../scripts/writer-loss-credit-review.mjs';
import {writerLossClosureEnabled,interruptedOperationalReleaseEnabled} from '../scripts/writer-loss-closure-policy.mjs';
import {acceptableEvidence,describeApprovalBlockers} from '../scripts/writer-loss-approval-workflow.mjs';

test('unposted credit sale requires a complete same-snapshot review',async t=>{
 assert.ok(readFileSync(new URL("./dell-credit-preview.sql",import.meta.url),"utf8").replaceAll("\r","").includes(creditSql+";"));
 const url='postgresql://postgres@127.0.0.1:55438/hardware_pos_ci';
 assert.equal(process.env.ARS_WAKE_ISOLATED_PG,'1');
 assert.equal(process.env.DATABASE_URL,url);
 const db=new pg.Client({connectionString:url});
 await db.connect();
 try{
  await db.query('SET search_path TO pg_temp,pg_catalog');
  for(const name of [
   'ars_gl_cutover','ars_gl_account_mappings','ars_gl_journals','ars_gl_lines','ars_business_partners',
   'ars_partner_capital_entries','ars_gl_import_obligations','ars_gl_import_receipt_allocations',
   'ars_gl_import_settlements','ars_gl_import_obligation_reviews','ars_gl_payroll_accruals',
   'ars_gl_employee_advance_disbursements','ars_gl_employee_advance_recoveries','ars_gl_salary_payments',
   'ars_gl_statutory_settlements','ars_financial_movements','ars_customer_cheques','ars_customer_cheque_events','ars_supplier_cheques','ars_supplier_cheque_events',
 'ars_historical_receivable_activations','ars_historical_receivable_payments',
 'ars_historical_payable_activations','ars_historical_payable_payments',
 'customer_credit_payments','ars_gl_sales_returns',
   'purchase_orders','purchase_order_items','supplier_payments'
  ])await db.query('CREATE TEMP TABLE '+name+'(id integer)');
  await db.query(`
   CREATE TEMP TABLE sales_transactions AS SELECT 'a' AS id,'s' AS shop_id,'inv' AS invoice_number,
    'c' AS customer_id,now() AS created_at,now() AS date,'Completed' AS status,null::timestamp AS refunded_at,
    'CREDIT SALE' AS payment_status,'Credit Account' AS payment_method,null::numeric AS cash_received,
    null::numeric AS change_due,1500::numeric AS total,1500::numeric AS subtotal,0 AS tax,0 AS discount_amount;
   CREATE TEMP TABLE customers AS SELECT 'c' AS id,'s' AS shop_id,1500 AS credit_balance;
   CREATE TEMP TABLE products AS SELECT 'p' AS id,'s' AS shop_id,8 AS quantity;
   CREATE TEMP TABLE ars_invoice_due_dates AS SELECT 'a' AS invoice_id,'s' AS shop_id,current_date+7 AS due_date;
   CREATE TEMP TABLE ars_invoice_requests AS SELECT 'a' AS id,'s' AS shop_id,'fp' AS fingerprint;
   CREATE TEMP TABLE sales_transaction_items AS SELECT 'a' AS transaction_id,'p' AS product_id,
    2 AS quantity,750 AS selling_price,null::text AS variant_id,null::text AS selling_unit_id,null::integer AS base_units_per_sale_unit,0 AS discount,0 AS discount_amount;
   CREATE TEMP TABLE stock_logs AS SELECT 'a' AS reference_id,'s' AS shop_id,'p' AS product_id,
    -2 AS quantity,'Stock Out' AS type,'Invoice Sale Checkout' AS reason;
   CREATE TEMP TABLE ars_financial_accounts(shop_id text);
  `);
  const s={business:'selected-checks-match',stockPayables:'estimate-review',partnerPayroll:'selected-checks-match',
   partner:'no-coverage',imports:'no-coverage',payroll:'no-coverage',financial:'review-required',inventory:'review-required'};
  const f={state:'control-review-required',compared:2,counts:{matched:0,mismatch:0,unmapped:0,'mapping-review':0,'posting-disabled':2}};
  const v={state:'inventory-review-required',productsInspected:1,invalidProducts:0,shopsWithDifferences:0,shopsWithoutValidMapping:1,shopsWithMatchingEstimate:0};
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const good=await reviewCredit(db,s,f,v);
  assert.equal(creditProfile(good),true);
  assert.equal(await reviewCredit(db,s,f,{...v,invalidProducts:1}),false);
  assert.equal(await reviewCredit(db,s,{...f,compared:3},v),false);
  assert.equal(await reviewCredit(db,{...s,imports:'unavailable'},f,v),false);
  for(const k of Object.keys(good)){
   assert.equal(reviewSectionMatches(good,{...good},k),true);
   assert.equal(reviewSectionMatches(good,{...good,[k]:'review-required'},k),false);
  }
  assert.equal(creditProfile({...good,partner:'no-coverage'}),false);
  assert.equal(writerLossClosureEnabled,false);
  assert.equal(interruptedOperationalReleaseEnabled,false);
  const e={state:'evidence-matched',sections:good,evidenceDigest:'a'.repeat(64),allSectionsAvailable:true};
  const r={checks:{restoreReceiptMatched:false},reconciliation:{sections:good}};
  assert.equal(acceptableEvidence(e,r),false);
  assert.equal(describeApprovalBlockers(e,r).startupAllowed,false);
  const ready={...r,startupAllowed:false,recoveryAllowed:false,checks:{incidentRetained:true,
   databaseIdentityMatched:true,noDatabaseActivityObserved:true,evidenceIntegrityMatched:true,restoreReceiptMatched:true},
   reconciliation:{sections:good,consistentAcrossSections:true,accountingVerified:false,startupAllowed:false,recoveryAllowed:false}};
  assert.deepEqual(summarizeEvidence(ready).sections,good);
  assert.equal(acceptableEvidence(e,ready),true);
  const attestation={schema:1,kind:'recovery-review-decision',evidenceDigest:e.evidenceDigest,
   reviewer:'fixture reviewer',reference:'fixture',decision:'Review accepted',recordedAt:new Date().toISOString(),
   attestationOnly:true,startupAllowed:false,recoveryAllowed:false,accountingVerified:false,
   continuousExclusionVerified:false,reviewerIdentityVerified:false,independenceVerified:false};
  assert.equal(matchesReviewDecision(attestation,e),true);
  assert.equal(matchesReviewDecision({...attestation,startupAllowed:true},e),false);
  assert.equal(matchesReviewDecision({...attestation,evidenceDigest:'b'.repeat(64)},e),false);
  for(const k of Object.keys(good)){
   assert.equal(matchesReviewDecision(attestation,{...e,sections:{...good,[k]:'no-coverage'}}),false);
  }
  assert.equal(acceptableEvidence(e,{...ready,unresolvedFindings:['payments']}),false);
  for(const key of Object.keys(ready.checks)){
   assert.equal(acceptableEvidence(e,{...ready,checks:{...ready.checks,[key]:false}}),false);
  }
  const changed={...ready,reconciliation:{...ready.reconciliation,sections:{...good,partner:'no-coverage'}}};
  assert.throws(()=>summarizeEvidence(changed));
  assert.equal(acceptableEvidence(e,changed),false);
  await db.query('ROLLBACK');
  for(const change of [
   'INSERT INTO ars_customer_cheques VALUES(1)','INSERT INTO ars_historical_receivable_payments VALUES(1)',
   'UPDATE sales_transaction_items SET selling_unit_id=1',
   'UPDATE customers SET credit_balance=1499','INSERT INTO customer_credit_payments VALUES(1)',
   'INSERT INTO ars_gl_sales_returns VALUES(1)','INSERT INTO ars_gl_cutover VALUES(1)',
   'INSERT INTO ars_gl_lines VALUES(1)','INSERT INTO ars_gl_import_obligation_reviews VALUES(1)',
   'INSERT INTO ars_gl_payroll_accruals VALUES(1)','INSERT INTO ars_partner_capital_entries VALUES(1)',
   'INSERT INTO sales_transactions SELECT * FROM sales_transactions','DELETE FROM ars_invoice_requests',
   'DELETE FROM ars_invoice_due_dates','UPDATE stock_logs SET quantity=-1',
   'UPDATE sales_transaction_items SET selling_price=0','DROP TABLE ars_gl_journals'
  ])await t.test(change,async()=>{
   await db.query('BEGIN');
   try{
    await db.query(change);
    assert.equal(await reviewCredit(db,s,f,v),false);
    await db.query('SELECT 1');
   }finally{await db.query('ROLLBACK');}
  });
 }finally{await db.end();}
});
