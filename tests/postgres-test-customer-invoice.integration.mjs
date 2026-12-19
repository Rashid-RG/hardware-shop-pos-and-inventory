import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {queueTestInvoiceAtSale,requestTestInvoice} from '../backend/services/testCustomerInvoice.mjs';

test('TEST customer invoice queue shares a single PostgreSQL record across checkout and manual delivery',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');
 assert.equal(url.pathname,'/hardware_pos_ci');
 const pool=new pg.Pool({connectionString:url.href,max:1});
 try{
  // Restrict all unqualified table names to this connection's temporary schema.
  await pool.query(`SET search_path=pg_temp;
   CREATE TEMP TABLE customers(id text,shop_id text,email text,created_at timestamptz);
   CREATE TEMP TABLE sales_transactions(id text,shop_id text,customer_id text,status text,date timestamptz);
   CREATE TEMP TABLE ars_gl_sales_returns(shop_id text,invoice_id text);
   CREATE TEMP TABLE ars_customer_email_preferences(shop_id text,customer_id text,customer_created_at timestamptz,email text,revision uuid,kinds jsonb,enabled boolean);
   CREATE TEMP TABLE ars_customer_email_verification(shop_id text,customer_id text,customer_created_at timestamptz,email text,preference_revision uuid,verified_at timestamptz);
   CREATE TEMP TABLE ars_customer_email_outbox(id text PRIMARY KEY,shop_id text,customer_id text,customer_created_at timestamptz,preference_revision uuid,recipient text,kind text,source_id text,state text DEFAULT 'held',UNIQUE(shop_id,kind,source_id));
   CREATE TEMP TABLE ars_customer_email_attempts(shop_id text,job_id text,state text);
   INSERT INTO customers VALUES('c','s','buyer@example.com',now()-interval '1 day');
   INSERT INTO sales_transactions VALUES('i','s','c','Completed',now()),('j','s','c','Completed',now());`);
  await pool.query(`INSERT INTO ars_customer_email_preferences SELECT shop_id,id,created_at,email,$1,'["invoice"]',true FROM customers`,[randomUUID()]);
  const req={shopId:'s',customerId:'c',invoiceId:'i',to:'buyer@example.com'};
  assert.equal(await requestTestInvoice(pool,req),'ineligible');
  await pool.query('INSERT INTO ars_customer_email_verification SELECT shop_id,customer_id,customer_created_at,email,revision,now() FROM ars_customer_email_preferences');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   assert.equal(await queueTestInvoiceAtSale(c,{...req,id:'i'}),true);
   await c.query('ROLLBACK');
   assert.equal((await c.query('SELECT * FROM ars_customer_email_outbox')).rowCount,0);
   await c.query('BEGIN');
   assert.equal(await queueTestInvoiceAtSale(c,{...req,id:'i'}),true);
   await c.query('COMMIT');
  }finally{c.release();}
  assert.equal(await requestTestInvoice(pool,req),'pending');
  await pool.query("INSERT INTO ars_customer_email_attempts SELECT shop_id,id,'accepted' FROM ars_customer_email_outbox");
  assert.equal(await requestTestInvoice(pool,req),'accepted');
  assert.equal(await requestTestInvoice(pool,{...req,invoiceId:'j',to:'other@example.com'}),'ineligible');
  assert.equal(await requestTestInvoice(pool,{...req,invoiceId:'j'}),'queued');
  assert.equal((await pool.query('SELECT * FROM ars_customer_email_outbox')).rowCount,2);
  await pool.query("UPDATE customers SET email='changed@example.com'");
  assert.equal(await requestTestInvoice(pool,req),'ineligible');
 }finally{await pool.end();}
});
