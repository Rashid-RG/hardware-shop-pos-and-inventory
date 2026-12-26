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
   CREATE TEMP TABLE products AS SELECT 'p' AS id,'s' AS shop_id,8 AS quantity,
    null::jsonb AS shared_stock_units,null::jsonb AS variants_json;
   CREATE TEMP TABLE ars_invoice_due_dates AS SELECT 'a' AS invoice_id,'s' AS shop_id,current_date+7 AS due_date;
   CREATE TEMP TABLE ars_invoice_requests AS SELECT 'a' AS id,'s' AS shop_id,'fp' AS fingerprint;
   CREATE TEMP TABLE sales_transaction_items AS SELECT 'a' AS transaction_id,'p' AS product_id,
    2 AS quantity,750 AS selling_price,null::text AS variant_id,null::text AS selling_unit_id,null::text AS selling_unit_label,null::integer AS base_units_per_sale_unit,0 AS discount,0 AS discount_amount;
   CREATE TEMP TABLE stock_logs AS SELECT 'a' AS reference_id,'s' AS shop_id,'p' AS product_id,
    -2 AS quantity,'Stock Out' AS type,'Invoice Sale Checkout' AS reason,'out' AS id;
   INSERT INTO stock_logs VALUES(null,'s','p',10,'Stock In','Initial Product Registration Intake','initial-stock-p');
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
  await t.test('two selling units of the same product require the precise deductions',async()=>{
   await db.query('BEGIN');
   try{
    await db.query(`
     UPDATE products SET shared_stock_units='{"baseUnit":"Piece","units":[{"id":"ea","label":"Piece","baseUnits":1,"sellingPrice":100},{"id":"box","label":"Box","baseUnits":4,"sellingPrice":400}]}'::jsonb;
     UPDATE sales_transaction_items SET quantity=3,selling_price=400,selling_unit_id='box',selling_unit_label='Box',base_units_per_sale_unit=4;
     INSERT INTO sales_transaction_items(transaction_id,product_id,quantity,selling_price,selling_unit_id,selling_unit_label,base_units_per_sale_unit,discount,discount_amount)
      VALUES('a','p',3,100,'ea','Piece',1,0,0);
     UPDATE stock_logs SET quantity=23 WHERE type='Stock In';
     UPDATE stock_logs SET quantity=-12 WHERE type='Stock Out';
     INSERT INTO stock_logs VALUES('a','s','p',-3,'Stock Out','Invoice Sale Checkout','out2');
    `);
    assert.equal(creditProfile(await reviewCredit(db,s,f,v)),true);
    for(const sql of [
     "UPDATE stock_logs SET quantity=CASE WHEN id='out' THEN -10 ELSE -5 END WHERE type='Stock Out'",
     "UPDATE stock_logs SET quantity=-15 WHERE id='out'; DELETE FROM stock_logs WHERE id='out2'",
     "UPDATE sales_transaction_items SET variant_id='variant' WHERE selling_unit_id='ea'",
     "UPDATE sales_transaction_items SET selling_unit_id='unknown' WHERE selling_unit_id='box'",
     "UPDATE sales_transaction_items SET base_units_per_sale_unit=0 WHERE selling_unit_id='box'",
     "UPDATE sales_transaction_items SET base_units_per_sale_unit=NULL WHERE selling_unit_id='box'",
     "UPDATE sales_transaction_items SET quantity=2147483647 WHERE selling_unit_id='box'",
     "UPDATE sales_transaction_items SET discount_amount=1 WHERE selling_unit_id='ea'",
     "UPDATE sales_transaction_items SET transaction_id='other' WHERE selling_unit_id='ea'",
     "UPDATE products SET shared_stock_units=jsonb_set(shared_stock_units,'{units,1,baseUnits}','5')",
     "UPDATE products SET shared_stock_units=jsonb_set(shared_stock_units,'{units}',(shared_stock_units->'units')||(shared_stock_units->'units'))",
     "UPDATE products SET shared_stock_units='{\"units\":false}'::jsonb"
    ]){
     await db.query('SAVEPOINT invalid_change');
     await db.query(sql);
     assert.equal(await reviewCredit(db,s,f,v),false,sql);
     await db.query('ROLLBACK TO SAVEPOINT invalid_change');
    }
    await db.query(`
     UPDATE sales_transaction_items SET quantity=1,selling_price=750,selling_unit_id='box',selling_unit_label='Box',base_units_per_sale_unit=4;
     UPDATE stock_logs SET quantity=CASE WHEN type='Stock In' THEN 16 ELSE -4 END;
    `);
    assert.equal(creditProfile(await reviewCredit(db,s,f,v)),true);
    await db.query("DELETE FROM stock_logs WHERE id='out2'; UPDATE products SET quantity=12");
    assert.equal(await reviewCredit(db,s,f,v),false);
   }finally{await db.query('ROLLBACK');}
  });
 }finally{await db.end();}
});
