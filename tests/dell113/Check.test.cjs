// Disposable Windows runner only. No access to any user installation.
'use strict';
const assert=require('node:assert/strict');
const {schema,groups,activity,snapshot,summarize}=require('./Check.cjs');
const {tableDigest,compare}=require('./Verify113.cjs');
const t=Object.fromEntries(schema.map(n=>[n,{rows:0}]));
assert.equal(Object.values(activity(t)).some(Boolean),false);
assert.throws(()=>activity({...t,customers:null}));
for(const [g,n] of Object.entries({partners:'ars_business_partners',imports:'ars_import_shipments',payroll:'ars_gl_payroll_accruals',purchases:'purchase_orders',money:'ars_financial_movements',prior:'ars_historical_payable_activations',ledger:'ars_gl_journals',billing:'sales_transactions'})){
 assert.equal(activity({...t,[n]:{rows:1}})[g],true);
}
console.log('PASS: missing tables and records in all eight groups');
async function test(){
 const env=process.env;
 assert.equal(env.GITHUB_ACTIONS,'true');
 assert.equal(env.RUNNER_ENVIRONMENT,'github-hosted');
 assert.match(env.REVIEW_CLUSTER,/^[0-9]{10,20}$/);
 const db=new (require('pg').Client)({user:'postgres',host:'127.0.0.1',port:55439,database:'hardware_pos_ci'});
 await db.connect();
 try{
  const id=(await db.query('select system_identifier::text as id from pg_control_system()')).rows[0];
  assert.equal(id.id,env.REVIEW_CLUSTER);
  const columns={customers:'shop_id text,credit_balance numeric,purchase_count integer,loyalty_balance integer',products:'shop_id text,id text,quantity integer,cost_price numeric,shared_stock_units jsonb,variants_json jsonb',stock_logs:'shop_id text,id text,product_id text,type text,quantity integer,reason text,reference_id text',ars_gl_cutover:'shop_id text,posting_enabled boolean',ars_gl_account_mappings:'shop_id text,mapping_kind text,source_id text',ars_financial_accounts:'shop_id text',suppliers:'shop_id text'};
  for(const n of schema)await db.query('CREATE TABLE public.'+n+' ('+(columns[n]||'id int')+')');
  await db.query("INSERT INTO customers SELECT 's',0,0,0 FROM generate_series(1,3); INSERT INTO products VALUES ('s','p',5,2,NULL,'[]'); INSERT INTO stock_logs VALUES ('s','initial-stock-p','p','Stock In',5,'Initial Product Registration Intake',NULL)");
  const {fingerprintPublicTables:fp}=await import('../../scripts/uninstall-table-fingerprints.mjs');
  const quiet=()=>({identityMatched:true,state:'no-activity-observed',applicationLocks:0,otherSessions:0,preparedTransactions:0});
  async function read(){
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const tables=await fp(db);await db.query('ROLLBACK');
   let facts;
   await compare(db,{}, {tableCount:125,tableSetDigest:tableDigest(tables)},quiet,fp,async(c,t)=>{facts=await snapshot(c,t);});
   return facts;
  }
  const a=await read();assert.equal(a.customers,3);assert.equal(a.flags.stock,true);
  assert.deepEqual(Object.keys(a.flags).filter(k=>a.flags[k]),['stock']);
  assert.match(summarize(a).join(' '),/matches initial entries only/);
  await db.query("UPDATE products SET quantity=4; UPDATE customers SET credit_balance=5; INSERT INTO ars_business_partners VALUES(1); INSERT INTO ars_import_shipments VALUES(1); INSERT INTO ars_gl_payroll_accruals VALUES(1)");
  const b=await read();for(const k of ['balances','stock_review','partners','imports','payroll'])assert.equal(b.flags[k],true);
  assert.match(summarize(b).join(' '),/needs review/);
  await db.query("UPDATE products SET shop_id='other',variants_json='[{}]'; INSERT INTO ars_gl_cutover VALUES('s',true); INSERT INTO ars_gl_account_mappings VALUES ('s','inventory','control')");
  const c=await read();for(const k of ['scope_review','complex_units','inventory_link','posting'])assert.equal(c.flags[k],true);
  await assert.rejects(snapshot(db,await (async()=>{await db.query('BEGIN');const v=await fp(db);await db.query('ROLLBACK');return v;})()),/Snapshot unavailable/);
  console.log('PASS: Windows PostgreSQL checks for initial stock, stock differences, nonzero credit, activity, shop isolation and read-only transactions');
 }finally{await db.end();}
}
if(process.argv[2]==='--ci')test().catch(e=>{console.error(e);process.exitCode=1;});
