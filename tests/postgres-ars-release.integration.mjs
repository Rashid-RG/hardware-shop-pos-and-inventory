import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {blockedDraftReader} from '../scripts/invoice-draft-read-probe.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initInvoiceDraftStore,heldRevision,moveInvoiceDraft,readInvoiceDraft,saveInvoiceDraft,discardInvoiceDraft} from '../backend/invoiceDraftStore.mjs';
import {shiftCash} from '../backend/shiftCash.ts';
const url=new URL(process.env.DATABASE_URL||'postgresql://invalid/invalid');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/hardware_pos_ci')throw Error('Requires isolated test database');
const {pool,initDbTables,addCustomerCreditPayment}=await import('../backend/db.ts');

test('collection methods, shift boundaries and held invoices',async t=>{
 await initDbTables();
 await initInvoiceDraftStore(pool);
 try{
  await t.test('draft cancellation probe identifies only the reader blocked by its own table lock',async()=>{
   const scope={ownerId:randomUUID(),ownerCreatedAt:new Date().toISOString(),shopId:randomUUID()};
   const locker=await pool.connect(), reader=await pool.connect();
   try{
    const pid=(await reader.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    for(const read of [heldRevision,readInvoiceDraft]){
     await locker.query('BEGIN');
     let pending;
     try{
      await locker.query('LOCK TABLE public.ars_editable_invoice_drafts IN ACCESS EXCLUSIVE MODE');
      assert.equal(await blockedDraftReader(locker),null);
      pending=read(reader,scope);
      pending.catch(()=>{});
      let observed=null;
      for(let n=0;n<100&&observed===null;n++){
       await delay(20);
       observed=await blockedDraftReader(locker);
      }
      assert.equal(observed,pid);
      assert.equal(await blockedDraftReader(pool),null);
     }finally{await locker.query('ROLLBACK');}
     assert.equal(await pending,null);
    }
   }finally{reader.release();locker.release();}
  });
  await t.test('unsupported payments never post in either accounting mode',async()=>{
   const date=new Date().toISOString().slice(0,10);
   for(const enabled of [false,true]){
    const shopId=randomUUID(),customerId=randomUUID();
    await pool.query("INSERT INTO customers(id,shop_id,name,loyalty_balance,purchase_count,credit_limit,credit_balance) VALUES($1,$2,'Demo',0,0,1000,350)",[customerId,shopId]);
    if(enabled)await pool.query("INSERT INTO ars_gl_cutover(shop_id,cutover_date,evidence,approved_by,posting_enabled) VALUES($1,$2,'Test','Test',true)",[shopId,date]);
    for(const paymentMethod of ['Credit Card','QR Code']){
     const p={id:'cpay-'+randomUUID(),shopId,customerId,customerName:'Demo',amount:25,date,paymentMethod,createdBy:'Test'};
     await assert.rejects(addCustomerCreditPayment(p,true),/Choose cash or bank/);
     assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM customer_credit_payments WHERE id=$1',[p.id])).rows[0].n,0);
     assert.equal(Number((await pool.query('SELECT credit_balance FROM customers WHERE id=$1',[customerId])).rows[0].credit_balance),350);
    }
   }
  });
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   await t.test('shop shift counts office receipts, handovers and outflows only once',async()=>{
    const shop=randomUUID(),opened=new Date(Date.now()-60000);
    for(const kind of ['Office Cash','Bank','Representative Cash']){
     const account=randomUUID();
     await c.query('INSERT INTO ars_financial_accounts(id,shop_id,name,kind,created_by) VALUES($1,$2,$3,$3,$4)',[account,shop,kind,'Owner']);
     for(const [name,amount] of [['Opening Balance',500],['Customer Collection',125.25],['Transfer In',25],['Expense',-15.75]]){
      await c.query("INSERT INTO ars_financial_movements(id,shop_id,account_id,amount,movement_kind,source_id,recorded_by,effective_date) VALUES($1,$2,$3,$4,$5,$1,'Operator',CURRENT_DATE)",[randomUUID(),shop,account,amount,name]);
     }
    }
    assert.deepEqual(await shiftCash(c,shop,opened,100),{incoming:150.25,outgoing:15.75,expected:234.5});
    assert.equal((await shiftCash(c,randomUUID(),opened,100)).expected,100);
   });
   await t.test('one held draft is isolated by owner, shop and revision and cannot replace a second invoice',async()=>{
    const scope={ownerId:randomUUID(),ownerCreatedAt:new Date().toISOString(),shopId:randomUUID()};
    const draft={schema:1,lines:[{productId:'p1',quantity:2,discount:0}],customerId:'A',discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account'};
    const a=await saveInvoiceDraft(c,scope,draft,null);
    const hold=await moveInvoiceDraft(c,scope,a.revision,'hold');
    assert.equal(hold.state,'saved');assert.equal(await readInvoiceDraft(c,scope),null);
    assert.equal(await heldRevision(c,{...scope,shopId:'other'}),null);
    assert.equal(await heldRevision(c,{...scope,ownerId:'other'}),null);
    const b=await saveInvoiceDraft(c,scope,{...draft,customerId:'B'},null);
    assert.equal((await moveInvoiceDraft(c,scope,hold.revision,'resume')).state,'conflict');
    assert.equal((await moveInvoiceDraft(c,scope,b.revision,'hold')).state,'conflict');
    assert.equal((await readInvoiceDraft(c,scope)).draft.customerId,'B');
    await discardInvoiceDraft(c,scope,b.revision);
    assert.equal((await moveInvoiceDraft(c,scope,hold.revision,'resume')).draft.customerId,'A');
    assert.equal(await heldRevision(c,scope),null);
    assert.equal((await moveInvoiceDraft(c,scope,a.revision,'hold')).state,'conflict');
   });
  }finally{await c.query('ROLLBACK');c.release();}
 }finally{await pool.end();}
});
