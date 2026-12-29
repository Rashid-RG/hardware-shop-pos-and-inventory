import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {installTransactionFence} from '../backend/transactionFence.ts';
import {randomUUID} from 'node:crypto';
import {queueTestInvoiceAtSale,requestTestInvoice} from '../backend/services/testCustomerInvoice.mjs';

test('TEST customer invoice queue shares a single PostgreSQL record across checkout and manual delivery',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');
 assert.equal(url.pathname,'/hardware_pos_ci');
 const pool=new pg.Pool({connectionString:url.href,max:1});
 // Exercise the installed pool wrapper, including a real aborted subtransaction.
 installTransactionFence(pool,async()=>{},async()=>{},async()=>{});
 try{
  // Restrict all unqualified table names to this connection's temporary schema.
  await pool.query(`SET search_path=pg_temp;
   CREATE TEMP TABLE checkout_stock(pieces integer);
   INSERT INTO checkout_stock VALUES (1089);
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
   await c.query('BEGIN');
   assert.equal((await c.query('SELECT * FROM ars_customer_email_outbox')).rowCount,0);
   await c.query("ALTER TABLE ars_customer_email_outbox ADD CONSTRAINT test_reject CHECK (kind <> 'invoice')");
   await c.query("INSERT INTO sales_transactions VALUES ('mail-failure','s','c','Completed',now())");
   await c.query('UPDATE checkout_stock SET pieces=pieces-12');
   assert.equal(await queueTestInvoiceAtSale(c,{...req,id:'mail-failure'}),false);
   // A rejected outbox insert must only undo the optional email work.
   await c.query('COMMIT');
   await c.query('BEGIN');
   assert.equal((await c.query('SELECT pieces FROM checkout_stock')).rows[0].pieces,1077);
   assert.equal((await c.query("SELECT id FROM sales_transactions WHERE id='mail-failure'")).rowCount,1);
   assert.equal((await c.query('SELECT * FROM ars_customer_email_outbox')).rowCount,0);
   await c.query('ALTER TABLE ars_customer_email_outbox DROP CONSTRAINT test_reject');
   assert.equal(await queueTestInvoiceAtSale(c,{...req,id:'i'}),true);
   assert.equal(await queueTestInvoiceAtSale(c,{...req,id:'i'}),false);
   await c.query('COMMIT');
   // A real named customer can purchase without registering a mailbox.
   await c.query('BEGIN');
   await c.query("INSERT INTO customers VALUES('no-mail','s','',now())");
   await c.query("INSERT INTO sales_transactions VALUES ('paper-sale','s','no-mail','Completed',now())");
   await c.query('UPDATE checkout_stock SET pieces=pieces-1');
   assert.equal(await queueTestInvoiceAtSale(c,{shopId:'s',customerId:'no-mail',id:'paper-sale'}),false);
   await c.query('COMMIT');
   // Verify the committed sale and stock together on the same temporary schema.
   await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   try{
    assert.equal((await c.query('SELECT pieces FROM checkout_stock')).rows[0].pieces,1076);
    assert.equal((await c.query("SELECT id FROM sales_transactions WHERE id='paper-sale'")).rowCount,1);
    assert.equal((await c.query("SELECT id FROM ars_customer_email_outbox WHERE customer_id='no-mail'")).rowCount,0);
   }finally{await c.query('ROLLBACK');}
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

import {initCustomerEmailPreferences} from '../backend/services/customerEmailPreferences.mjs';
import {initCustomerEmailDelivery} from '../backend/services/customerEmailDelivery.mjs';
import {initCustomerEmailReminders} from '../backend/services/customerEmailReminders.mjs';
import {initCustomerEmailStatements} from '../backend/services/customerEmailStatements.mjs';
import {prepareHeldCustomerEmail} from '../backend/services/customerEmailPreparation.mjs';

test('installed TEST mail schema survives restart and rechecks ledger, sale and consent before submission',async()=>{
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');
 assert.equal(url.pathname,'/hardware_pos_ci');
 const schema='mail_test_'+randomUUID().replaceAll('-','');
 const pool=new pg.Pool({connectionString:url.href,max:1,options:'-c search_path='+schema});
 const initialize=async()=>{
  await initCustomerEmailPreferences(pool);
  await initCustomerEmailDelivery(pool);
  await initCustomerEmailReminders(pool);
  await initCustomerEmailStatements(pool);
 };
 try{
  await pool.query('CREATE SCHEMA '+schema);
  await initialize();
  await pool.query(`CREATE TABLE customers(id text,shop_id text,email text,created_at timestamptz);
   CREATE TABLE sales_transactions(id text,shop_id text,customer_id text,status text,date timestamptz,
    invoice_number text,customer_name text,subtotal numeric,tax numeric,discount_amount numeric,total numeric,payment_method text,wholesale_meta jsonb);
   CREATE TABLE sales_transaction_items(id text,transaction_id text,product_id text,product_name text,quantity numeric,selling_price numeric,discount numeric,discount_amount numeric);
   CREATE TABLE ars_invoice_due_dates(shop_id text,invoice_id text,due_date date);
   CREATE TABLE ars_gl_sales_returns(shop_id text,invoice_id text);
   CREATE TABLE ars_gl_cutover(shop_id text,posting_enabled boolean);
   CREATE TABLE ars_gl_journals(id text,shop_id text,source_kind text,source_id text);
   INSERT INTO customers VALUES('c','s','buyer@example.com',now()-interval '1 day');
   INSERT INTO sales_transactions VALUES('i','s','c','Completed',now(),'10010','Test Buyer',100,0,0,100,'Cash','{"lineMathVersion":1}');
   INSERT INTO sales_transaction_items VALUES('1','i','p','Hammer',1,100,0,0);
   INSERT INTO ars_customer_email_preferences SELECT shop_id,id,created_at,email,true,'["invoice"]',7,gen_random_uuid(),'test','tester',now() FROM customers;
   INSERT INTO ars_customer_email_verification(shop_id,customer_id,customer_created_at,email,preference_revision,challenge_id,expires_at,verified_at)
    SELECT shop_id,customer_id,customer_created_at,email,revision,gen_random_uuid(),now()+interval '10 minutes',now() FROM ars_customer_email_preferences;`);
  assert.equal(await requestTestInvoice(pool,{shopId:'s',customerId:'c',invoiceId:'i',to:'buyer@example.com'}),'queued');
  await initialize();
  const {rows:[{id}]}=await pool.query('SELECT id FROM ars_customer_email_outbox');
  const opts={db:pool,jobId:id,shop:{id:'s',name:'Test Shop'},renderInvoice:async()=>Buffer.from('%PDF-1.4\n%%EOF\n')};
  assert.equal(await (await prepareHeldCustomerEmail(opts)).validateSource(),false);
  const message=await prepareHeldCustomerEmail({...opts,allowUnpostedTestInvoice:true});
  assert.equal(await message.validateSource(),true);
  const check=async(sql,expected)=>{
   await pool.query(sql);
   assert.equal(await message.validateSource(),expected,sql);
  };
  await check("INSERT INTO ars_gl_cutover VALUES('s',false)",true);
  await check("INSERT INTO ars_gl_sales_returns VALUES('s','i')",false);
  await check('DELETE FROM ars_gl_sales_returns',true);
  await check('UPDATE ars_gl_cutover SET posting_enabled=true',false);
  await check("INSERT INTO ars_gl_journals VALUES('j','s','Sale','i')",true);
  await check("INSERT INTO ars_gl_journals VALUES('r','s','Reversal','j')",false);
  await check('UPDATE ars_gl_cutover SET posting_enabled=false',false);
  await check('DELETE FROM ars_gl_journals',true);
  await check('UPDATE ars_customer_email_preferences SET enabled=false',false);
 }finally{
  try{await pool.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');}finally{await pool.end();}
 }
});

test('offline TEST contact save, link confirmation and contact change stay separate from billing',async t=>{
 const {initCustomerEmailPreferences,readCustomerEmailPreferences,invalidateChangedCustomerEmail}=await import('../backend/services/customerEmailPreferences.mjs');
 const {scheduleInvoiceLink,processInvoiceLink,retryInvoiceLink}=await import('../backend/services/invoiceEmailLinks.mjs');
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');
 assert.equal(url.pathname,'/hardware_pos_ci');
 const db=new pg.Pool({connectionString:url.href,max:1});
 t.after(()=>db.end());
 const input={shopId:'shop',customerId:'customer',email:'buyer@example.org',owner:randomUUID(),actor:'owner'};
 await db.query(`SET search_path=pg_temp;
  CREATE TEMP TABLE customers(id text,shop_id text,created_at timestamptz DEFAULT NOW(),email text);
  CREATE TEMP TABLE ars_business_email_owner(id text,revision uuid,enabled boolean,transport text,user_id text,verified_at timestamptz);
  CREATE TEMP TABLE ars_customer_email_verification(shop_id text,customer_id text,customer_created_at timestamptz,email text,preference_revision uuid,
   challenge_id uuid,digest text,expires_at timestamptz,attempts integer,requested_at timestamptz,verified_at timestamptz,PRIMARY KEY(shop_id,customer_id));
  INSERT INTO customers(id,shop_id,email) VALUES('customer','shop','buyer@example.org')`);
 await db.query("INSERT INTO ars_business_email_owner VALUES('owner',$1,true,'managed','owner',NOW())",[input.owner]);
 await initCustomerEmailPreferences(db);
 await initCustomerEmailPreferences(db);
 for(const patch of [{email:''},{customerId:'cust-walkin'},{email:'other@example.com'},{actor:'other'},{shopId:'foreign'}]){
  assert.equal(await scheduleInvoiceLink(db,{...input,...patch}),false);
 }
 assert.equal(await scheduleInvoiceLink(db,input),true);
 assert.equal(await scheduleInvoiceLink(db,input),false);
 const read=()=>readCustomerEmailPreferences(db,input.shopId,input.customerId);
 const first=await read();
 assert.equal(first.enabled,false);
 assert.equal(first.invoiceLink,'queued');
 let retained=null,verified=false,offline=true,confirmed=false;
 const guard={installationRevision:input.owner,retainChallenge:async(s,id)=>{retained=id;return true;},
  authorizeChallenge:async(s,id)=>id===retained,attestVerifiedChallenge:async(s,id)=>{verified=id===retained;return verified;},authorizeConsent:async()=>verified};
 const context={guard,current:async()=>true,binding:{},client:{customerVerification:async args=>{
  assert.ok(await args.stillCurrent());
  assert.equal(args.customerEmail,input.email);
  if(offline)return {state:'held-for-review'};
  return {state:confirmed?'verified':'waiting',challengeId:args.challengeId};
 }}};
 const run=async()=>{
  await db.query('UPDATE ars_customer_email_preferences SET link_next=NOW()');
  return processInvoiceLink({db,shopId:'shop',context,allowed:()=>true});
 };
 assert.equal(await run(),'deferred');
 const id=retained;
 assert.equal((await read()).enabled,false);
 offline=false;
 assert.equal(await run(),'waiting');
 assert.equal(retained,id);
 await db.query("UPDATE ars_customer_email_preferences SET link_started=NOW()-interval '12 minutes'");
 assert.equal(await run(),'expired');
 assert.equal(await retryInvoiceLink(db,{...input,revision:first.revision}),true);
 assert.equal(await run(),'waiting');
 assert.notEqual(retained,id);
 confirmed=true;
 assert.equal(await run(),'confirmed');
 assert.equal(await run(),'idle');
 assert.deepEqual((await read()).kinds,['invoice']);
 assert.equal((await db.query('SELECT * FROM ars_customer_email_preference_events')).rowCount,1);
 assert.equal((await db.query('SELECT * FROM ars_customer_email_verification WHERE verified_at IS NOT NULL')).rowCount,1);
 const next='new@example.org';
 await db.query('UPDATE customers SET email=$1',[next]);
 await invalidateChangedCustomerEmail(db,'shop','customer',next,'owner');
 assert.equal((await read()).enabled,false);
 assert.ok(await scheduleInvoiceLink(db,{...input,email:next}));
 assert.notEqual((await read()).revision,first.revision);
 assert.equal((await read()).enabled,false);
});
