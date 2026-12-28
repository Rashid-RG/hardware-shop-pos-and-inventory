// Only the newly created, empty Windows Actions PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {fixture} from './packed-credit-fixture.mjs';
import {comparePackedCredit,packedCreditSql} from '../scripts/writer-loss-packed-review.mjs';
import {fingerprintPublicTables} from '../scripts/uninstall-table-fingerprints.mjs';

test('read-only box sale review matches a retained backup across multiple unpaid invoices',async t=>{
 const url='postgresql://postgres@127.0.0.1:55438/hardware_pos_ci';
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.GITHUB_REF,'refs/heads/codex/ars-1111-packed-credit-review-test');
 assert.equal(process.env.ARS_WAKE_ISOLATED_PG,'1');
 assert.equal(process.env.DATABASE_URL,url);
 const db=new pg.Client({connectionString:url});
 await db.connect();
 t.after(()=>db.end());
 const identity=(await db.query(`SELECT system_identifier::text AS "systemIdentifier",
   current_database() AS database, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid"
   FROM pg_control_system()`)).rows[0];
 assert.equal((await db.query("SELECT 1 FROM pg_tables WHERE schemaname='public'")).rowCount,0);
 for(const table of [
  'ars_gl_cutover','ars_gl_account_mappings','ars_gl_journals','ars_gl_lines','ars_business_partners',
  'ars_partner_capital_entries','ars_gl_import_obligations','ars_gl_import_receipt_allocations',
  'ars_gl_import_settlements','ars_gl_import_obligation_reviews','ars_gl_payroll_accruals',
  'ars_gl_employee_advance_disbursements','ars_gl_employee_advance_recoveries','ars_gl_salary_payments',
  'ars_gl_statutory_settlements','ars_financial_movements','ars_customer_cheques','ars_customer_cheque_events',
  'ars_supplier_cheques','ars_supplier_cheque_events','ars_historical_receivable_activations',
  'ars_historical_receivable_payments','customer_credit_payments','ars_gl_sales_returns','ars_gl_sales_return_lines',
  'ars_gl_sales_return_refunds','ars_gl_customer_advances','ars_invoice_cost_corrections','ars_editable_invoice_drafts'
 ])await db.query('CREATE TABLE public.'+table+' (id integer)');
 await db.query(`
  CREATE TABLE customers(id text,shop_id text,credit_balance numeric);
  INSERT INTO customers VALUES ('a','shop',160),('b','shop',30);
  CREATE TABLE products(id text,shop_id text,quantity integer,shared_stock_units jsonb);
  INSERT INTO products VALUES('p','shop',17,'{"units":[{"id":"piece","baseUnits":1},{"id":"case","baseUnits":6}]}');
  CREATE TABLE sales_transactions AS SELECT id,'shop' AS shop_id,id AS invoice_number,customer_id,
   now()-days*interval '1 day' AS created_at,now() AS date,'Completed' AS status,NULL::timestamptz AS refunded_at,
   'Credit Account' AS payment_method,'CREDIT SALE' AS payment_status,0 AS cash_received,0 AS change_due,
   total,total AS subtotal,0 AS tax,0 AS discount_amount
   FROM (VALUES ('one','a',2,40),('two','b',1,30),('three','a',0,120)) s(id,customer_id,days,total);
  CREATE TABLE sales_transaction_items(transaction_id text,product_id text,quantity integer,base_units_per_sale_unit integer,
    selling_price numeric,selling_unit_id text,variant_id text,discount numeric,discount_amount numeric);
  INSERT INTO sales_transaction_items VALUES ('one','p',2,1,20,'piece',null,0,0),
   ('two','p',1,1,30,'piece',null,0,0),('three','p',2,6,60,'case',null,0,0);
  CREATE TABLE ars_invoice_due_dates AS SELECT id AS invoice_id,shop_id,current_date+7 AS due_date FROM sales_transactions;
  CREATE TABLE ars_invoice_requests AS SELECT id,shop_id,'test-'||id AS fingerprint FROM sales_transactions;
  CREATE TABLE stock_logs AS SELECT transaction_id AS reference_id,'shop' AS shop_id,product_id,
    -(quantity*base_units_per_sale_unit) AS quantity,'Stock Out' AS type,'Invoice Sale Checkout' AS reason
    FROM sales_transaction_items;
  INSERT INTO stock_logs VALUES(NULL,'shop','p',32,'Stock In','Initial Product Registration Intake');
 `);
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const tables=await fingerprintPublicTables(db);
 await db.query('ROLLBACK');
 const {root,incident}=await fixture(t,tables);
 const run=()=>comparePackedCredit(db,root,incident,identity);
 assert.equal(await run(),'packed-credit-compared');
 assert.equal(await comparePackedCredit(db,root,incident,{...identity,databaseOid:'0'}),'unconfirmed');
 const second=new pg.Client({connectionString:url});
 await second.connect();
 try{assert.equal(await run(),'unconfirmed');}finally{await second.end();}
 // Each negative case is rolled back. Evaluate SQL separately
 // so that an unrelated fingerprint mismatch cannot hide a comparison bug.
 const cases=[
  "UPDATE customers SET credit_balance=CASE id WHEN 'a' THEN 159 ELSE 31 END",
  "UPDATE stock_logs SET quantity=-2 WHERE reference_id='three'",
  "UPDATE sales_transaction_items SET base_units_per_sale_unit=1 WHERE transaction_id='three'",
  "UPDATE sales_transactions SET payment_status='PAID' WHERE id='one'",
  "UPDATE sales_transactions SET payment_method='Cash' WHERE id='two'",
  "UPDATE sales_transactions SET refunded_at=now() WHERE id='two'",
  "UPDATE sales_transactions SET created_at=now()",
  "UPDATE sales_transactions SET invoice_number='repeat'",
  "UPDATE sales_transaction_items SET quantity=NULL WHERE transaction_id='one'",
  "UPDATE sales_transaction_items SET selling_price=0 WHERE transaction_id='three'",
  "UPDATE products SET shared_stock_units=null",
  "UPDATE products SET quantity=16",
  "DELETE FROM ars_invoice_requests WHERE id='two'",
  "INSERT INTO ars_invoice_requests SELECT * FROM ars_invoice_requests LIMIT 1",
  "UPDATE ars_invoice_due_dates SET due_date=current_date-2 WHERE invoice_id='two'",
  "INSERT INTO sales_transaction_items SELECT * FROM sales_transaction_items LIMIT 1",
  "INSERT INTO stock_logs SELECT * FROM stock_logs WHERE reference_id='three'",
  "INSERT INTO customer_credit_payments VALUES(1)",
  "INSERT INTO ars_customer_cheques VALUES(1)",
  "INSERT INTO ars_gl_payroll_accruals VALUES(1)",
  "INSERT INTO ars_gl_journals VALUES(1)",
  "INSERT INTO ars_editable_invoice_drafts VALUES(1)"
 ];
 for(const change of cases)await t.test(change,async()=>{
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try{
   await db.query(change);
   const {linked,quantities,protected_snapshot}=(await db.query(packedCreditSql)).rows[0];
   assert.equal(protected_snapshot,false);
   assert.equal(linked===true && quantities===true,false);
  }finally{await db.query('ROLLBACK');}
 });
 assert.equal(await run(),'packed-credit-compared');
 await db.query("UPDATE ars_invoice_requests SET fingerprint='changed' WHERE id='three'");
 assert.equal(await run(),'unconfirmed');
 await db.query("DROP TABLE ars_gl_journals");
 assert.equal(await run(),'unconfirmed');
 assert.equal((await db.query('SELECT 1')).rowCount,1);
});
