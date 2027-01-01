import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import pg from 'pg';

// A separate process, CI database only, random schema, no shop/production URL.
const url=new URL(process.env.DATABASE_URL||'postgresql://invalid/invalid');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
assert.equal(url.pathname,'/hardware_pos_ci','Refuse non-CI database');
assert.equal(url.search,'','Do not inherit connection overrides or options');
const full=process.env.ARS_DB_SCALE==='full';
const N=full?100000:10000,customers=5000,products=10000,shop='scale-shop';
const schema='scale_ci_'+randomUUID().replaceAll('-','');
const scoped=new URL(url);scoped.searchParams.set('options','-c search_path='+schema);
const original=process.env.DATABASE_URL;
const admin=new pg.Client({connectionString:url.toString()});

test('operational scale: populated schema, index migration, receivable reconciliation and concurrent SQL guards',{timeout:240000},async()=>{
 let pool,created=false;
 const metrics={profile:full?'full':'ci',invoices:N,items:N*10,payments:N*5/2,stockLogs:N*10,customers,products};
 const timed=async(name,fn)=>{const start=performance.now();const result=await fn();metrics[name+'Ms']=Math.round((performance.now()-start)*100)/100;return result;};
 await admin.connect();
 try{
  await admin.query('CREATE SCHEMA '+schema);created=true;
  process.env.DATABASE_URL=scoped.toString();
  const db=await import('../backend/db.ts');pool=db.pool;
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema);
  await db.initDbTables();
  const {initFinancialAccounts}=await import('../backend/financialAccounts.ts');
  const {initOperationalDatabaseIndexes,auditOperationalRelationships,auditOperationalSchema}=await import('../backend/operationalDatabaseAudit.ts');
  const {receivableAging}=await import('../backend/receivableAging.ts');
  await initFinancialAccounts(pool);
  await timed('seed',async()=>{
   const c=await pool.connect();
   try{
    await c.query('BEGIN');
    await c.query(`INSERT INTO customers(id,shop_id,name,credit_balance,credit_limit)
      SELECT 'c-'||g,$1,'Synthetic customer '||g,($2::int/5000)*75,1000000 FROM generate_series(1,5000) g`,[shop,N]);
    await c.query(`INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,warranty,description)
      SELECT 'p-'||g,$1,'Synthetic product '||g,'SKU-'||g,'CI','Hardware',7,10,100000,'','' FROM generate_series(1,10000) g`,[shop]);
    await c.query(`INSERT INTO sales_transactions(id,shop_id,invoice_number,date,customer_id,customer_name,cashier_name,subtotal,tax,total,payment_method,status)
      SELECT 'i-'||g,$1,'CI-'||g,TIMESTAMPTZ '2025-01-01 00:00:00+00'+(g%365)*INTERVAL '1 day','c-'||((g-1)%5000+1),'Synthetic','CI',100,0,100,'Credit Account','Completed' FROM generate_series(1,$2::int) g`,[shop,N]);
    await c.query(`INSERT INTO sales_transaction_items(transaction_id,product_id,product_name,quantity,selling_price,cost_price)
      SELECT 'i-'||g,'p-'||(((g-1)*10+k-1)%10000+1),'Synthetic',1,10,7 FROM generate_series(1,$1::int) g CROSS JOIN generate_series(1,10) k`,[N]);
    await c.query(`INSERT INTO customer_credit_payments(id,shop_id,customer_id,customer_name,amount,date,payment_method,invoice_id)
      SELECT 'pay-'||g||'-'||k,$1,'c-'||((g-1)%5000+1),'Synthetic',10,DATE '2025-01-02'+(g%365),'Cash','i-'||g FROM generate_series(1,$2::int) g CROSS JOIN LATERAL generate_series(1,CASE WHEN g<=$2::int/2 THEN 3 ELSE 2 END) k`,[shop,N]);
    await c.query(`INSERT INTO stock_logs(id,shop_id,date,product_id,product_name,type,quantity,reason,user_name,reference_id)
      SELECT 'log-'||g||'-'||k,$1,TIMESTAMPTZ '2025-01-01 00:00:00+00'+(g%365)*INTERVAL '1 day','p-'||(((g-1)*10+k-1)%10000+1),'Synthetic','Out',1,'Synthetic history','CI','i-'||g FROM generate_series(1,$2::int) g CROSS JOIN generate_series(1,10) k`,[shop,N]);
    await c.query('COMMIT');
   }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  });
  // Rehearse index creation on already-populated relations, scoped to this
  // generated schema. Only the ten new nonunique indexes are removed/rebuilt.
  const names=['ars_sales_shop_date','ars_sales_credit_customer','ars_sales_items_transaction','ars_purchase_shop_supplier','ars_purchase_items_order','ars_customer_payment_bill','ars_customer_payment_invoice','ars_supplier_payment_order','ars_stock_history_product','ars_invoice_print_transaction'];
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema);
  for(const name of names)await pool.query('DROP INDEX '+schema+'.'+name);
  await timed('populatedIndexMigration',()=>initOperationalDatabaseIndexes(pool));
  await initOperationalDatabaseIndexes(pool);
  await pool.query('ANALYZE sales_transactions; ANALYZE sales_transaction_items; ANALYZE customer_credit_payments; ANALYZE stock_logs; ANALYZE customers; ANALYZE products');
  const indexes=(await pool.query(`SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname=ANY($2::text[]) AND i.indisvalid`,[schema,names])).rows;
  assert.equal(indexes.length,names.length);
  const counts=(await pool.query(`SELECT (SELECT count(*) FROM sales_transactions)::int AS invoices,(SELECT count(*) FROM sales_transaction_items)::int AS items,(SELECT count(*) FROM customer_credit_payments)::int AS payments,(SELECT count(*) FROM stock_logs)::int AS logs`)).rows[0];
  assert.deepEqual(counts,{invoices:N,items:N*10,payments:N*5/2,logs:N*10});
  const report=await timed('receivableAging',()=>receivableAging(pool,shop));
  assert.equal(report.invoiceOutstanding,N*75);assert.equal(report.recordedReceivable,N*75);
  assert.equal(report.needsReview,0);assert.equal(report.invoices.length,N);
  assert.equal(report.customers.length,customers);assert.equal(report.pendingCheques,0);
  for(const account of report.customers){
   assert.equal(account.invoice_balance,(N/customers)*75);
   assert.equal(account.historical_balance,0);
   assert.equal(account.difference,0);
  }
  const audit=await timed('relationshipAudit',()=>auditOperationalRelationships(pool,shop));
  assert.equal(audit.requiresReview,false);
  const catalog=await auditOperationalSchema(pool);
  assert.deepEqual(catalog.missingTables,[]);
  assert.deepEqual(catalog.missingPrimaryKeys,[]);
  assert.deepEqual(catalog.invalidIndexes,[]);
  assert.deepEqual(catalog.unvalidatedConstraints,[]);
  assert.ok(catalog.constraints.some(c=>c.table==='sales_transaction_items'&&c.kind==='f'&&c.definition.includes('sales_transactions')));
  assert.ok(catalog.indexes.some(i=>i.name==='ars_customer_payment_bill'&&i.valid&&i.ready));
  metrics.schema={tables:catalog.tables.length,columns:catalog.columns.length,constraints:catalog.constraints.length,indexes:catalog.indexes.length,nullableShopColumns:catalog.nullableShopColumns};

  // Observe planner selection and execution, without forcing an index or
  // treating variable CI runner timing as an SLA.
  const queries=[
   ['customerBills',"SELECT id,total FROM sales_transactions WHERE shop_id=$1 AND customer_id='c-1' AND payment_method='Credit Account' AND status='Completed' ORDER BY date,id"],
   ['invoiceLines',"SELECT i.* FROM sales_transaction_items i JOIN sales_transactions t ON t.id=i.transaction_id WHERE t.shop_id=$1 AND i.transaction_id='i-1' ORDER BY i.id"],
   ['paymentHistory',"SELECT amount FROM customer_credit_payments WHERE shop_id=$1 AND customer_id='c-1' AND invoice_id='i-1' ORDER BY date,id"],
   ['stockHistory',"SELECT id,quantity FROM stock_logs WHERE shop_id=$1 AND product_id='p-1' ORDER BY date DESC,id LIMIT 50"]
  ];
  metrics.plans={};
  for(const [name,sql] of queries){
   const plan=(await pool.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+sql,[shop])).rows[0]['QUERY PLAN'][0];
   const used=[];const walk=p=>{if(p['Index Name'])used.push(p['Index Name']);for(const child of p.Plans||[])walk(child);};walk(plan.Plan);
   metrics.plans[name]={executionMs:plan['Execution Time'],indexes:used,sharedHitBlocks:plan.Plan['Shared Hit Blocks']??0,sharedReadBlocks:plan.Plan['Shared Read Blocks']??0};
  }
  // Disposable SQL concurrency primitive, not an end-to-end checkout test.
  // Eight contenders each attempt to take 3 units from a stock of 10.
  await pool.query("UPDATE products SET quantity=10 WHERE shop_id=$1 AND id='p-1'",[shop]);
  const stock=await Promise.all(Array.from({length:8},()=>pool.query("UPDATE products SET quantity=quantity-3 WHERE shop_id=$1 AND id='p-1' AND quantity>=3 RETURNING quantity",[shop])));
  assert.equal(stock.filter(r=>r.rowCount===1).length,3);
  assert.equal((await pool.query("SELECT quantity FROM products WHERE shop_id=$1 AND id='p-1'",[shop])).rows[0].quantity,1);
  // The same conditional update pattern protects a nonnegative balance.
  const debt=(N/customers)*75;
  const collections=await Promise.all(Array.from({length:8},()=>pool.query("UPDATE customers SET credit_balance=credit_balance-$2 WHERE shop_id=$1 AND id='c-1' AND credit_balance >= $2 RETURNING credit_balance",[shop,debt/3])));
  assert.equal(collections.filter(r=>r.rowCount===1).length,3);
  assert.equal(Number((await pool.query("SELECT credit_balance FROM customers WHERE shop_id=$1 AND id='c-1'",[shop])).rows[0].credit_balance),0);
  // The two synthetic contention checks are intentionally not business
  // journal writes. Restore their starting values before rechecking reports.
  await pool.query("UPDATE products SET quantity=100000 WHERE shop_id=$1 AND id='p-1'",[shop]);
  await pool.query("UPDATE customers SET credit_balance=$2 WHERE shop_id=$1 AND id='c-1'",[shop,debt]);
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   await c.query("UPDATE customers SET credit_balance=0 WHERE shop_id=$1 AND id='c-1'",[shop]);
   await c.query('ROLLBACK');
  }finally{c.release();}
  assert.equal((await receivableAging(pool,shop)).needsReview,0);
  metrics.schemaBytes=Number((await pool.query(`SELECT COALESCE(SUM(pg_total_relation_size(c.oid)),0)::text AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r'`,[schema])).rows[0].bytes);
  if(process.env.ARS_DB_SCALE_BACKUP==='1'){
   const {verifyScaleBackup}=await import('./fixtures/ars-scale-backup.mjs');
   metrics.backup=await verifyScaleBackup({url,schema,source:pool});
  }
  console.log('ARS_DB_SCALE_METRICS '+JSON.stringify(metrics));
 }finally{
  try{if(pool)await pool.end();}finally{
   process.env.DATABASE_URL=original;
   try{if(created)await admin.query('DROP SCHEMA '+schema+' CASCADE');}finally{await admin.end();}
  }
 }
});
