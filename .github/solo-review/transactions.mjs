// The parent supplies newly generated, mutually independent disposable clusters.
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync,realpathSync} from 'node:fs';
import {basename,join} from 'node:path';
import {createHash} from 'node:crypto';
import {fingerprintPublicTables,assertFingerprintMatch} from '../../scripts/uninstall-table-fingerprints.mjs';
const {SOLO_ROLE:role,SOLO_PORT:port,SOLO_PASSWORD:secret,SOLO_CLUSTER:cluster,SOLO_ROOT:root}=process.env;
assert.ok(['source','copy'].includes(role)&&/^\d{4,5}$/.test(port)&&!['5432','5433','5434'].includes(port));
assert.ok(!process.env.DATABASE_URL&&!process.env.ARS_RUNTIME_ROOT&&/^[a-f0-9]{64}$/.test(secret)&&/^\d+$/.test(cluster));
assert.ok(basename(root).startsWith('ars-fictional-only-')&&existsSync(join(root,role,'postmaster.pid')));
const sourceOff=()=>assert.equal(existsSync(join(root,'source','postmaster.pid')),false);
if(role==='copy')sourceOff();
process.env.DATABASE_URL='postgresql://postgres:'+secret+'@127.0.0.1:'+port+'/hardware_pos_ci';
const {pool,initDbTables,checkoutTransaction,addCustomerCreditPayment}=await import('../../backend/db.ts');
const {initFinancialAccounts}=await import('../../backend/financialAccounts.ts');
const compare=join(root,'comparison.json');
const snapshot=async()=>{
 const c=await pool.connect();
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  return await fingerprintPublicTables(c);
 }finally{await c.query('ROLLBACK');c.release();}
};
const sum=async sql=>Number((await pool.query(sql)).rows[0].v);
const state=async()=>({
 sales:await sum('SELECT count(*) AS v FROM sales_transactions'),
 lines:await sum('SELECT count(*) AS v FROM sales_transaction_items'),
 issues:await sum("SELECT count(*) AS v FROM stock_logs WHERE type='Stock Out'"),
 units:await sum("SELECT -sum(quantity) AS v FROM stock_logs WHERE type='Stock Out'"),
 pieces:await sum("SELECT quantity AS v FROM products WHERE id='pack'"),
 singles:await sum("SELECT quantity AS v FROM products WHERE id='single'"),
 balance:await sum("SELECT credit_balance AS v FROM customers WHERE id='buyer'"),
 payments:await sum('SELECT count(*) AS v FROM customer_credit_payments'),
 cash:await sum("SELECT coalesce(sum(amount),0) AS v FROM ars_financial_movements WHERE movement_kind='Customer Collection'"),
 requests:await sum('SELECT count(*) AS v FROM ars_invoice_requests')
});
const businessDay='2026-12-24';
function post(id){
 const tx={id,shopId:'practice',invoiceNumber:'SAMPLE-'+id,date:businessDay+'T08:00:00.000Z',
  customerId:'buyer',customerName:'Sample customer',cashierName:'Sample cashier',items:[
   {productId:'pack',productName:'Sample pack',sellingUnitId:'box',sellingUnitLabel:'Box',baseUnitsPerSaleUnit:6,quantity:1,sellingPrice:60,costPrice:30,discount:0},
   {productId:'single',productName:'Sample single',quantity:2,sellingPrice:20,costPrice:10,discount:0}],
  subtotal:100,tax:0,discountAmount:0,total:100,paymentMethod:'Credit Account',paymentStatus:'CREDIT SALE'};
 return (change=false)=>checkoutTransaction(structuredClone(tx),'Store Manager','Practice',undefined,undefined,
  {actor:'Practice Manager',fingerprint:createHash('sha256').update(JSON.stringify(tx)+(change?'changed':'')).digest('hex')},
  {dueDate:'2099-12-31',evidence:'Fictional terms',recordedBy:'Practice Manager'});
}
const pay=(amount=35)=>addCustomerCreditPayment({id:'sample-payment',shopId:'practice',customerId:'buyer',customerName:'Sample customer',
 invoiceId:'copy-only',amount,date:businessDay,paymentMethod:'Cash',createdBy:'Practice Manager'},true,'cash');
const original={sales:1,lines:2,issues:2,units:8,pieces:24,singles:18,balance:100,payments:0,cash:0,requests:1};
try{
 const {rows:[identity]}=await pool.query("SELECT current_database() AS db, system_identifier::text AS sid, current_setting('data_directory') AS dir FROM pg_control_system()");
 assert.equal(identity.db,'hardware_pos_ci');
 assert.equal(identity.sid,cluster);
 assert.equal(realpathSync(identity.dir),realpathSync(join(root,role)));
 if(role==='source'){
  assert.equal(await sum("SELECT count(*) AS v FROM pg_tables WHERE schemaname='public'"),0);
  await initDbTables();await initFinancialAccounts(pool);
  await pool.query(`
   INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description,shared_stock_units)
    VALUES ('pack','practice','Sample pack','test-a','Demo','Sample',5,10,30,1,'None','Sample',
    '{"baseUnit":"Piece","units":[{"id":"piece","label":"Piece","sellingPrice":10,"baseUnits":1},{"id":"box","label":"Box","sellingPrice":60,"baseUnits":6}]}'),
    ('single','practice','Sample single','test-b','Demo','Sample',10,20,20,1,'None','Sample',null);
   INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance) VALUES('buyer','practice','Sample customer',0,0,500,0);
   INSERT INTO ars_financial_accounts(id,shop_id,name,kind,created_by) VALUES('cash','practice','Test cash','Office Cash','Practice Manager')`);
  assert.equal((await post('retained')()).replayed,false);
  assert.deepEqual(await state(),original);
  writeFileSync(compare,JSON.stringify(await snapshot()),{flag:'wx',mode:0o600});
  console.log('PASS seeded fictional multi-line pack invoice');
 }else{
  const saved=JSON.parse(readFileSync(compare));
  assertFingerprintMatch(saved,await snapshot());
  assert.deepEqual(await state(),original);sourceOff();
  console.log('PASS all restored public tables match before checkout');
  assert.equal((await post('retained')()).replayed,true);
  await assert.rejects(post('retained')(true),/already used for different/);
  assertFingerprintMatch(saved,await snapshot());
  console.log('PASS retained invoice retry and conflicting request');
  const sell=post('copy-only');
  assert.deepEqual((await Promise.all([sell(),sell()])).map(r=>r.replayed).sort(),[false,true]);
  const after={sales:2,lines:4,issues:4,units:16,pieces:18,singles:16,balance:200,payments:0,cash:0,requests:2};
  assert.deepEqual(await state(),after);
  console.log('PASS concurrent invoice retries applied exactly one stock deduction per line');
  await Promise.all([pay(),pay()]);
  const settled=await snapshot();
  await pay();await assert.rejects(pay(36),/already used for different/);
  assertFingerprintMatch(settled,await snapshot());
  assert.deepEqual(await state(),{...after,balance:165,payments:1,cash:35});
  assert.equal(await sum("SELECT count(*) AS v FROM ars_financial_movements WHERE movement_kind='Customer Collection'"),1);
  sourceOff();
  console.log('PASS concurrent and later payment retries preserved one receipt, movement and customer balance');
 }
}finally{await pool.end();}
