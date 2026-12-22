import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {initInvoiceDraftStore} from '../backend/invoiceDraftStore.mjs';
import {reviewTestRecords,applyTestRecord} from '../backend/testRecordCleanup.mjs';

const connectionString=process.env.ARS_CLEANUP_TEST_URL;
test('TEST cleanup in a disposable schema',{skip:!connectionString},async t=>{
  const c=new pg.Client({connectionString});
  await c.connect();
  try{
    const schema='cleanup_'+randomUUID().replaceAll('-','');
    await c.query('BEGIN; CREATE SCHEMA '+schema+'; SET LOCAL search_path TO '+schema);
    await initInvoiceDraftStore(c);
    await c.query(`
      CREATE TABLE customers(id text primary key,shop_id text,name text,created_at timestamptz default now(),
        purchase_count int default 0,loyalty_balance int default 0,credit_balance numeric default 0);
      CREATE TABLE products(id text primary key,shop_id text,name text,quantity int,sku text,created_at timestamptz default now());
      CREATE TABLE stock_logs(id text,shop_id text,product_id text,type text,reason text,quantity int,reference_id text);
      CREATE TABLE quotations(shop_id text,customer_id text,items jsonb);
      CREATE TABLE payments(customer_id text);
      CREATE TABLE sales_transactions(id text primary key,shop_id text,customer_id text,customer_name text,
        invoice_number text,total numeric,status text,payment_method text,date timestamptz default now());
      CREATE TABLE sales_transaction_items(id serial primary key,transaction_id text,product_id text,product_name text);
      CREATE TABLE ars_customer_email_preferences(shop_id text,customer_id text,revision uuid,customer_created_at timestamptz,
        email text,enabled boolean,kinds jsonb,overdue_days int,evidence text,actor text);
      CREATE TABLE ars_customer_email_preference_events (LIKE ars_customer_email_preferences);
      CREATE TABLE activity_logs(id text,shop_id text,date timestamptz,user_name text,role text,action text,details text);
    `);
    const scope={shopId:'main',ownerId:'admin',ownerCreatedAt:'today'};
    const customer='cust-'+randomUUID(), product='prod-'+randomUUID(), other='cust-'+randomUUID();
    const review=()=>reviewTestRecords(c,scope);
    const row=async id=>(await review()).find(x=>x.id===id);
    const apply=(r,retain=assert.fail,refund=assert.fail)=>applyTestRecord(c,scope,{reviewed:true,...r},'owner',retain,refund);
    await c.query("INSERT INTO customers(id,shop_id,name) VALUES ($1,'main','TEST HARDWARE STORE'),($2,'east','TEST B'),($3,'main','Testament'),('cust-walkin','main','TEST')",[customer,other,'cust-'+randomUUID()]);
    await t.test('branch, reserved IDs, stale previews, linked payments and explicit confirmation',async()=>{
      assert.deepEqual((await review()).map(r=>r.id),[customer]);
      const r=await row(customer);
      await assert.rejects(apply({...r,reviewed:false}),/Review required/);
      await assert.rejects(apply({...r,confirmation:'REMOVE'}),/Review required/);
      await c.query("UPDATE customers SET name='TEST changed' WHERE id=$1",[customer]);
      await assert.rejects(apply(r),/Review required/);
      await c.query('INSERT INTO payments VALUES ($1)',[customer]);
      await assert.rejects(apply(await row(customer)),/Review required/);
      await c.query('DELETE FROM payments');
    });
    await t.test('quoted and moved products protected, original intake audited',async()=>{
      await c.query("INSERT INTO products VALUES ($1,'main','[TEST] Tile',5,'T1')",[product]);
      await c.query("INSERT INTO stock_logs VALUES ('initial-stock-'||$1,'main',$1,'Stock In','Initial Product Registration Intake',5,NULL)",[product]);
      await c.query("INSERT INTO quotations VALUES ('main',NULL,$1)",[JSON.stringify([{productId:product}])]);
      assert.ok((await row(product)).blocked);
      await c.query('DELETE FROM quotations; UPDATE stock_logs SET quantity=4');
      assert.ok((await row(product)).blocked);
      await c.query('UPDATE stock_logs SET quantity=5');
      await apply(await row(product));
      assert.equal(await row(product),undefined);
      assert.equal(JSON.parse((await c.query('SELECT details FROM activity_logs')).rows[0].details).intake.quantity,5);
    });
    await t.test('only own draft discarded, consent revocation retained before removal',async()=>{
      const id=randomUUID(),revision=randomUUID();
      await c.query("INSERT INTO ars_editable_invoice_drafts VALUES ('admin','today','main',$1,$2)",[id,JSON.stringify({customerId:customer,lines:[]})]);
      assert.ok((await row(customer)).blocked);
      assert.ok(!(await reviewTestRecords(c,{...scope,ownerId:'other'})).some(x=>x.id===id));
      await apply(await row(id));
      await c.query("INSERT INTO ars_customer_email_preferences VALUES ('main',$1,$2,now(),'test@example.org',true,'[\"invoice\"]',7,'ok','owner')",[customer,revision]);
      const r=await row(customer);
      await assert.rejects(apply(r,()=>{throw Error('disk failure')}),/disk failure/);
      assert.ok(await row(customer));
      let retained;
      await apply(r,x=>{retained=x});
      assert.equal(retained.preferenceRevision,revision);
      assert.equal(await row(customer),undefined);
      assert.deepEqual((await c.query('SELECT enabled FROM ars_customer_email_preference_events')).rows,[{enabled:false}]);
    });
    await t.test('mixed and credit sales blocked, cash routes through refund and retains history',async()=>{
      const buyer='cust-'+randomUUID(),item='prod-'+randomUUID();
      await c.query("INSERT INTO customers VALUES ($1,'main','TEST Buyer')",[buyer]);
      await c.query("INSERT INTO products VALUES ($1,'main','TEST Tile',0,'T2')",[item]);
      await c.query("INSERT INTO sales_transactions VALUES ('bill','main',$1,'TEST Buyer','INV1',100,'Completed','Cash')",[buyer]);
      await c.query("INSERT INTO sales_transaction_items(transaction_id,product_id,product_name) VALUES ('bill',$1,'TEST Tile'),('bill','other','Live')",[item]);
      await assert.rejects(apply(await row('bill')),/Review required/);
      await c.query("DELETE FROM sales_transaction_items WHERE product_id='other'; UPDATE sales_transactions SET payment_method='Credit'");
      assert.ok((await row('bill')).blocked);
      await c.query("UPDATE sales_transactions SET payment_method='Cash'");
      // A failed outbox write must reach the transaction owner before any success audit.
      await c.query('SAVEPOINT before_refund');
      await assert.rejects(apply(await row('bill'),assert.fail,async(db,id)=>{
        await db.query("UPDATE sales_transactions SET status='Refunded' WHERE id=$1",[id]);
        throw Error('outbox unavailable');
      }),/outbox unavailable/);
      assert.equal((await c.query("SELECT 1 FROM activity_logs WHERE details::jsonb->>'id'='bill'")).rowCount,0);
      await c.query('ROLLBACK TO SAVEPOINT before_refund');
      assert.equal((await row('bill')).blocked,'');
      await apply(await row('bill'),assert.fail,async(db,id,shop)=>{
        assert.equal(shop,'main');
        await db.query("UPDATE sales_transactions SET status='Refunded' WHERE id=$1",[id]);
      });
      for(const id of [buyer,item,'bill'])assert.ok((await row(id)).blocked);
    });
  }finally{
    await c.query('ROLLBACK');
    await c.end();
  }
});
