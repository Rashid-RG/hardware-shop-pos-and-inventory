import {strict as assert} from 'node:assert';
import pg from 'pg';
import {createHash} from 'node:crypto';
import {compareCurrent} from './idle-snapshot.cjs';
import {inspectRecoveryDatabase} from '../scripts/writer-loss-database-inspection.mjs';
import {fingerprintPublicTables} from '../scripts/uninstall-table-fingerprints.mjs';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.platform,'win32');
const config={database:'hardware_pos_ci',user:'postgres',host:'127.0.0.1',port:55438};
const client=()=>new pg.Client({...config,options:'-c default_transaction_read_only=on'});
const setup=new pg.Client(config),db=client();
await setup.connect();
const names=['customers','sales_transactions','sales_transaction_items','ars_invoice_requests','ars_invoice_due_dates','ars_gl_sales_returns','customer_credit_payments','supplier_payments','ars_financial_movements','ars_customer_cheques','ars_supplier_cheques','ars_historical_receivable_payments','ars_historical_payable_payments','ars_gl_journals','ars_gl_lines','ars_gl_import_settlements','ars_gl_salary_payments','ars_partner_capital_entries','ars_editable_invoice_drafts'];
while(names.length<125)names.push('test_'+names.length);
await setup.query(names.map(n=>'CREATE TABLE public.'+n+'(id integer, label text)').join(';'));
await setup.query("INSERT INTO customers VALUES(2,'two'),(1,'one'),(3,'three')");
const expected=(await setup.query('SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()')).rows[0];
await setup.query('BEGIN');
const source=await fingerprintPublicTables(setup);
await setup.query('ROLLBACK');
const report={state:'fresh-incident-backup-verified',observationOnly:true,tableCount:125,tableSetDigest:createHash('sha256').update(JSON.stringify(Object.entries(source).sort(([a],[b])=>a<b?-1:a>b?1:0))).digest('hex'),startupAllowed:false,recoveryAllowed:false};
await setup.end();
await db.connect();
const run=(who=expected,record=report)=>compareCurrent(db,who,record,inspectRecoveryDatabase,fingerprintPublicTables);
try{
 const result=await run();
 assert(result.allMatched&&!result.startupAllowed&&!result.recoveryAllowed);
 await assert.rejects(run({...expected,databaseOid:'0'}));
 await assert.rejects(run(expected,{...report,startupAllowed:true}));
 const other=new pg.Client(config);
 await other.connect();
 try{
  await assert.rejects(run());
  await other.query("UPDATE customers SET label='changed' WHERE id=1");
 }finally{await other.end();}
 const diff=await run();
 assert(diff.checks.customers&&!diff.checks.tableData&&!diff.allMatched);
 const writes=new pg.Client(config);
 await writes.connect();
 try{await writes.query("INSERT INTO sales_transactions VALUES(1,'invoice'); INSERT INTO customer_credit_payments VALUES(1,'credit'); INSERT INTO ars_editable_invoice_drafts VALUES(1,'draft'); INSERT INTO ars_gl_journals VALUES(1,'entry')");}finally{await writes.end();}
 const changed=await run();
 for(const key of ['noSales','noPayments','noDrafts','noPostings'])assert.equal(changed.checks[key],false);
 await assert.rejects(compareCurrent(db,expected,report,inspectRecoveryDatabase,async c=>c.query('DELETE FROM public.customers')),e=>e.code==='25006');
 assert.equal((await db.query('SELECT count(*)::int AS count FROM customers')).rows[0].count,3);
 console.log('PASS 125 tables, same-count drift, OID mismatch, report rejection, second session, sales, credit, drafts, journals, read-only rollback');
}finally{await db.end();}
