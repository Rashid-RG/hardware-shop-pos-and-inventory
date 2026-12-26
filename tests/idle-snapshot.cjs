// Compare the current read-only snapshot to the existing isolated restore
// report. No operator approval, transaction replay or startup capability.
'use strict';
const {createHash}=require('node:crypto');
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=tables=>hash(JSON.stringify(Object.entries(tables).sort(([a],[b])=>a<b?-1:a>b?1:0)));
const sales=['sales_transactions','sales_transaction_items','ars_invoice_requests','ars_invoice_due_dates','ars_gl_sales_returns'];
const payments=['customer_credit_payments','supplier_payments','ars_financial_movements','ars_customer_cheques','ars_supplier_cheques','ars_historical_receivable_payments','ars_historical_payable_payments'];
const accounting=['ars_gl_journals','ars_gl_lines','ars_gl_import_settlements','ars_gl_salary_payments','ars_partner_capital_entries'];
async function compareCurrent(db,expected,report,inspectRecoveryDatabase,fingerprintPublicTables) {
 const quiet=async()=>{
   const seen=await inspectRecoveryDatabase(db,expected);
   if(seen.state!=='no-activity-observed'||seen.identityMatched!==true)throw Error('database identity, read-only access or other sessions');
 };
 if(!report||report.state!=='fresh-incident-backup-verified'||report.observationOnly!==true||
    report.tableCount!==125||!/^[0-9a-f]{64}$/.test(report.tableSetDigest)||
    report.startupAllowed!==false||report.recoveryAllowed!==false)throw Error('report');
 await quiet();
 let result;
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  await db.query("SET LOCAL search_path=pg_catalog");
  await db.query("SET LOCAL lock_timeout='2s'");
  await db.query("SET LOCAL statement_timeout='15s'");
  await db.query("SET LOCAL row_security=off");
  const status=await db.query("SELECT current_setting('transaction_read_only')='on' AND current_setting('transaction_isolation')='repeatable read' AS ok");
  if(status.rows[0]?.ok!==true)throw Error('read-only snapshot unavailable');
  await quiet();
  const tables=await fingerprintPublicTables(db);
  const empty=names=>names.every(name=>tables[name]?.rows===0);
  const count=Object.keys(tables).length;
  const checks={
   tableData:count===report.tableCount&&digest(tables)===report.tableSetDigest,
   customers:tables.customers?.rows===3,
   noSales:empty(sales),
   noPayments:empty(payments),
   noDrafts:empty(['ars_editable_invoice_drafts']),
   noPostings:empty(accounting)
  };
  result={checks,count,allMatched:Object.values(checks).every(Boolean),
   startupAllowed:false,recoveryAllowed:false,continuousExclusionVerified:false};
 }finally{await db.query('ROLLBACK');}
 await quiet();
 return result;
}
module.exports={compareCurrent};
