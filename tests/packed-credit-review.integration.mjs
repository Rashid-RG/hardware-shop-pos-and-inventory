// Only the newly created, empty Windows Actions PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {realpathSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,dirname,basename} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {heldMailProblem} from '../scripts/held-mail-review.mjs';
import {systemEventSource} from '../backend/services/systemNotificationEvents.mjs';
import {compareUnderMaintenance} from '../scripts/windows-held-timeout-review.mjs';
import {fixture} from './packed-credit-fixture.mjs';
import {comparePackedCredit,packedCreditSql} from '../scripts/writer-loss-packed-review.mjs';
import {fingerprintPublicTables} from '../scripts/uninstall-table-fingerprints.mjs';

test('read-only box sale review matches a retained backup across multiple unpaid invoices',async t=>{
 const url='postgresql://postgres@127.0.0.1:55438/hardware_pos_ci';
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.ok(['refs/heads/codex/ars-1111-packed-credit-review-test','refs/heads/codex/ars-1112-single-owner-recovery-test'].includes(process.env.GITHUB_REF));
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
 await db.query(`
  UPDATE sales_transaction_items SET quantity=1,selling_price=45 WHERE transaction_id='three';
  INSERT INTO sales_transaction_items VALUES ('three','p',1,6,45,'case',null,0,0),
    ('three','p',2,1,15,'piece',null,0,0);
  UPDATE stock_logs SET quantity=-6 WHERE reference_id='three';
  INSERT INTO stock_logs VALUES ('three','shop','p',-6,'Stock Out','Invoice Sale Checkout'),
    ('three','shop','p',-2,'Stock Out','Invoice Sale Checkout');
  UPDATE products SET quantity=15;
  ALTER TABLE stock_logs ADD COLUMN created_at timestamptz DEFAULT now();
  CREATE TABLE users(email text,role text,id text,created_at timestamptz);
  INSERT INTO users VALUES('operator@example.invalid','Super Admin','owner-a',now()-interval '3 days');
  CREATE TABLE ars_business_email_owner (id text PRIMARY KEY,user_id text,user_created_at timestamptz,
    email text,verified_at timestamptz,enabled boolean,transport text);
  INSERT INTO ars_business_email_owner SELECT 'owner',id,created_at,email,now()-interval '1 day',true,'managed' FROM users;
  CREATE TABLE suppliers(id text,shop_id text);
  CREATE TABLE supplier_payments(amount numeric,shop_id text,supplier_id text,purchase_order_id text);
  CREATE TABLE purchase_orders(id text,shop_id text,supplier_id text);
  ALTER TABLE customer_credit_payments ADD COLUMN amount numeric,ADD COLUMN customer_id text,ADD COLUMN shop_id text,ADD COLUMN invoice_id text;
  ALTER TABLE ars_gl_journals ADD COLUMN shop_id text;
  ALTER TABLE ars_gl_lines ADD COLUMN shop_id text,ADD COLUMN journal_id int,ADD COLUMN line_no int,ADD COLUMN debit numeric,ADD COLUMN credit numeric,ADD COLUMN account_code text;
  CREATE TABLE ars_gl_accounts(shop_id text,code text);
  CREATE TABLE ars_business_email_outbox(shop_id text,invoice_id text,state text,id text,owner_revision uuid,snapshot jsonb);
  CREATE TABLE ars_customer_email_outbox(id text,shop_id text,customer_id text,kind text,source_id text);
  CREATE TABLE ars_customer_email_attempts(job_id text,shop_id text,state text);
  INSERT INTO ars_customer_email_outbox VALUES('job','shop','a','invoice','three');
  INSERT INTO ars_customer_email_attempts VALUES('job','shop','accepted');
 `);
 const revision='00000000-0000-4000-8000-000000000001';
 const day='2026-01-01';
 const system={kind:'local-backup-verified',day};
 const digest='daily-summary:'+createHash('sha256').update(JSON.stringify(['shop',day])).digest('hex');
 for(const [shop,source,state,id,snapshot] of [
  ['owner-account','registration-welcome','accepted','welcome-owner:'+revision,{schema:4,name:'Owner'}],
  ['shop','three','accepted','invoice-owner:three',{schema:1,shopName:'Shop',invoice:{id:'three',shopId:'shop',invoiceNumber:'three'}}],
  ['shop',digest,'queued','digest-owner:'+digest,{schema:3,shopName:'Shop',digest:{salesDay:day}}],
  ['owner-system',systemEventSource(system),'blocked','system-owner:'+systemEventSource(system),{schema:5,event:system}]
 ])await db.query('INSERT INTO ars_business_email_outbox VALUES($1,$2,$3,$4,$5,$6)',[shop,source,state,id,revision,snapshot]);
 assert.equal(await heldMailProblem(db),null,'non-invoice notices do not require a sale');
 for(const [change,code] of [
  ...['uncertain','preparing','sending'].map(v=>["UPDATE ars_business_email_outbox SET state='"+v+"' WHERE shop_id='owner-account'",'EMAIL-OWNER-STATE']),
  ["UPDATE ars_business_email_outbox SET state=NULL",'EMAIL-OWNER-STATE'],
  ["UPDATE ars_business_email_outbox SET owner_revision=NULL WHERE shop_id='owner-account'",'EMAIL-OWNER-SOURCE'],
  ["UPDATE ars_business_email_outbox SET snapshot='{}' WHERE shop_id='owner-account'",'EMAIL-OWNER-SOURCE'],
  ["UPDATE ars_business_email_outbox SET shop_id='other' WHERE id LIKE 'digest-owner:%'",'EMAIL-OWNER-SOURCE'],
  ["UPDATE ars_business_email_outbox SET invoice_id='wrong' WHERE shop_id='owner-system'",'EMAIL-OWNER-SOURCE'],
  ["UPDATE sales_transactions SET invoice_number='wrong' WHERE id='three'",'EMAIL-OWNER-INVOICE'],
  ["UPDATE ars_business_email_outbox SET shop_id='wrong' WHERE invoice_id='three'",'EMAIL-OWNER-INVOICE'],
  ["UPDATE ars_customer_email_attempts SET state='uncertain'",'EMAIL-CUSTOMER-STATE'],
  ["UPDATE ars_customer_email_attempts SET shop_id='other'",'EMAIL-ATTEMPT-LINK'],
  ["UPDATE ars_customer_email_outbox SET customer_id='b'",'EMAIL-CUSTOMER-INVOICE']
 ])await t.test('mail check '+change,async()=>{
  await db.query('BEGIN');
  try{
   await db.query(change);
   assert.equal(await heldMailProblem(db),code);
  }finally{await db.query('ROLLBACK');}
 });
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const multi=await fixture(t,await fingerprintPublicTables(db));
 await db.query('ROLLBACK');
 assert.equal(await run(),'unconfirmed','a matching sale cannot replace the original incident snapshot');
 const compareMulti=()=>comparePackedCredit(db,multi.root,multi.incident,identity);
 assert.equal(await compareMulti(),'packed-credit-compared','cases and pieces of the same product are counted once per line');
 const cases=[
  "UPDATE stock_logs SET quantity=CASE quantity WHEN -6 THEN -5 ELSE -4 END WHERE reference_id='three'",
  "UPDATE sales_transaction_items SET selling_price=15.01 WHERE selling_unit_id='piece' AND transaction_id='three'",
  "UPDATE stock_logs SET reference_id=CASE reference_id WHEN 'one' THEN 'two' ELSE 'one' END WHERE reference_id IN ('one','two')",
  "UPDATE sales_transaction_items SET transaction_id='orphan' WHERE transaction_id='two'",
  "DELETE FROM sales_transaction_items WHERE transaction_id='two'",
  "INSERT INTO stock_logs VALUES ('three','shop','p',0,'Stock In','Other')",
  "UPDATE sales_transaction_items SET selling_price=NULL WHERE selling_unit_id='piece' AND transaction_id='three'",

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
 assert.equal(await compareMulti(),'packed-credit-compared');
 const timestamp=(await db.query("SELECT now()+interval '1 hour' AS later")).rows[0].later.toISOString();
 const held={...multi.incident,recordedAt:timestamp};
 const check=(extra={})=>compareUnderMaintenance({
  client:new pg.Client({connectionString:url}),expected:identity,incident:held,
  snapshot:async()=>({receipt:multi.report}),assertStopped:async()=>true,...extra
 });
 await assert.rejects(check(),/Other database clients/);
 await db.end();
 await t.test('owner and blocked reference survive a disposable PostgreSQL restart and backup comparison',async()=>{
  const {prepareHeldReference,compareHeldOwnerReference}=await import('../scripts/windows-held-review-request.mjs');
  const initial={receipt:multi.report};
  const read=()=>prepareHeldReference({client:new pg.Client({connectionString:url}),expected:identity,
   incident:held,snapshot:async()=>initial,assertStopped:async()=>true,config:{}});
  const byOwner=(id='owner-a',email='operator@example.invalid')=>compareHeldOwnerReference({
    client:new pg.Client({connectionString:url}),expected:identity,
    incident:held,snapshot:async()=>initial,assertStopped:async()=>true,config:{}
  },id,email);
  const baseline=await read();
  assert.deepEqual(await byOwner(),baseline);
  await assert.rejects(byOwner('another'),{reviewCode:'OWNER'});
  await assert.rejects(byOwner('owner-a','different@example.invalid'),{reviewCode:'OWNER'});
  assert.equal(baseline.route,'SUPPORT-REVIEW');
  assert.match(baseline.reference,/^[a-f0-9]{64}$/);
  assert.equal(baseline.startupAllowed,false);
  assert.equal(baseline.approvalGranted,false);
  assert.equal(process.platform,'win32');
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
  const bin=process.env.ARS_CI_PG_BIN;
  const copy='ars_copy_'+randomUUID().replaceAll('-','');
  const dataPath=realpathSync(process.env.ARS_CI_PG_DATA);
  assert.match(basename(dataPath),/^wake-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);
  const maintenance=new pg.Client({connectionString:url});
  await maintenance.connect();
  try{
   const data=(await maintenance.query('SHOW data_directory')).rows[0].data_directory;
   assert.equal(realpathSync(data).toLowerCase(),realpathSync(process.env.ARS_CI_PG_DATA).toLowerCase());
   assert.equal(dirname(realpathSync(data)).toLowerCase(),realpathSync(process.env.RUNNER_TEMP).toLowerCase());
   await maintenance.query('CREATE DATABASE '+copy);
  }finally{await maintenance.end();}
  const dump=join(multi.root,'isolated-ci.dump');
  const run=(name,args)=>execFileSync(join(bin,name+'.exe'),['-w','-h','127.0.0.1','-p','55438','-U','postgres',...args],{timeout:60000});
  run('pg_dump',['-Fc','-f',dump,'hardware_pos_ci']);
  run('pg_restore',['-d',copy,'--no-owner','--no-privileges','--exit-on-error',dump]);
  let firstBoot;
  for(let pass=0;pass<2;pass++){
   if(pass===1){
    // The sole restart command in this rehearsal. Only the job's disposable
    // loopback cluster, never an installed runtime or a user's Docker service.
    const guard=new pg.Client({connectionString:url});
    await guard.connect();
    try{
     const row=(await guard.query(`SELECT current_setting('data_directory') AS dir,
       system_identifier::text AS system, pg_postmaster_start_time()::text AS boot,
       (SELECT count(*)::int FROM pg_stat_activity WHERE backend_type='client backend'
         AND pid<>pg_backend_pid()) AS others,
       (SELECT count(*)::int FROM pg_prepared_xacts) AS prepared FROM pg_control_system()`)).rows[0];
     assert.equal(realpathSync(row.dir).toLowerCase(),dataPath.toLowerCase());
     assert.equal(row.system,identity.systemIdentifier);
     assert.equal(row.boot,firstBoot);
     assert.equal(row.others,0);
     assert.equal(row.prepared,0);
    }finally{await guard.end();}
    execFileSync(join(bin,'pg_ctl.exe'),['-D',dataPath,'-l',dataPath+'.log','-m','fast','-w',
      '-o','-p 55438 -h 127.0.0.1','restart'],{timeout:90000,stdio:'ignore',windowsHide:true});
   }
   const clone=new pg.Client({connectionString:url.replace('hardware_pos_ci',copy)});
   await clone.connect();
   try{
    const observed=(await clone.query(`SELECT current_database() AS n, pg_postmaster_start_time()::text AS boot,
      system_identifier::text AS system FROM pg_control_system()`)).rows[0];
    assert.equal(observed.n,copy);
    assert.equal(observed.system,identity.systemIdentifier);
    if(pass===0)firstBoot=observed.boot;
    else assert.notEqual(observed.boot,firstBoot);
    await clone.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables=Object.entries(await fingerprintPublicTables(clone)).sort(([a],[b])=>a<b?-1:a>b?1:0);
    assert.equal(tables.length,multi.report.tableCount);
    assert.equal(createHash('sha256').update(JSON.stringify(tables)).digest('hex'),multi.report.tableSetDigest);
    const {linked,quantities}=(await clone.query(packedCreditSql)).rows[0];
    assert.equal(linked,true);assert.equal(quantities,true);
    assert.equal(await heldMailProblem(clone),null);
    await clone.query('ROLLBACK');
   }finally{await clone.end();}
  }
  assert.deepEqual(await read(),baseline);
  assert.deepEqual(await byOwner(),baseline);
  await assert.rejects(byOwner('another'),{reviewCode:'OWNER'});
  assert.equal(baseline.recoveryAllowed,false);
  assert.equal(baseline.automaticReplayAllowed,false);
  // A killed Windows process cannot execute the normal finally blocks.
  // Restart the review in a different process after both clients disappear.
  if(process.env.GITHUB_REF==='refs/heads/codex/ars-1112-single-owner-recovery-test'){
   const {fork}=await import('node:child_process');
   const {once}=await import('node:events');
   const {setTimeout:delay}=await import('node:timers/promises');
   const {HANDOFF_CLASS,WRITER_ID,TRANSACTION_FENCE_ID}=await import('../scripts/database-handoff-gate.mjs');
   const childRun=async phase=>{
    const child=fork(new URL('./held-process-fixture.mjs',import.meta.url),[],{execArgv:[],windowsHide:true});
    const timeout=AbortSignal.timeout(30000);
    const exited=once(child,'exit',{signal:timeout});
    try{
     const message=once(child,'message',{signal:timeout});
     child.send({phase,expected:identity,root:multi.root,incident:held,receipt:multi.report});
     const result=await Promise.race([message,exited]);
     assert.equal(result[0]?.phase,phase,'Child exited before the expected checkpoint');
     if(phase==='reopen'){
      assert.deepEqual(result[0].evidence,baseline);
      assert.deepEqual(await exited,[0,null]);
     }else{
      assert.deepEqual(result[0].keys,phase==='partial'?[WRITER_ID]:[WRITER_ID,TRANSACTION_FENCE_ID]);
      assert.equal(child.kill('SIGKILL'),true);
      const [code,signal]=await exited;
      assert.ok(signal==='SIGKILL'||(Number.isInteger(code)&&code!==0));
     }
    }finally{
     if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    }
   };
   for(const phase of ['partial','both']){
    await childRun(phase);
    const observer=new pg.Client({connectionString:url});
    await observer.connect();
    try{
     for(let i=0;;i++){
      const {rows:[row]}=await observer.query(`SELECT
       NOT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
        AND backend_type='client backend' AND pid<>pg_backend_pid()) AND
       NOT EXISTS(SELECT 1 FROM pg_locks WHERE database=$1 AND locktype='advisory' AND classid=$2) AND
       NOT EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=current_database()) AS quiet`,
       [identity.databaseOid,HANDOFF_CLASS]);
      if(row.quiet)break;
      assert.ok(i<100,'Interrupted writer did not drain');
      await delay(50);
     }
    }finally{await observer.end();}
    await childRun('reopen');
    console.log('Fresh process confirmed unchanged owner, held reference and records after interruption:',phase);
   }
  }
 });
 await t.test('held writer changes sessions under the table locks and returns without enabling sales',async t=>{
  const {withMaintenanceSession}=await import('../scripts/database-maintenance-session.mjs');
  const {withMaintenanceTableFence}=await import('../scripts/database-maintenance-table-fence.mjs');
  const {withExclusiveDesktopReview}=await import('../scripts/desktop-exclusive-review.mjs');
  const {probeHeldWriter}=await import('../scripts/windows-held-writer-probe.mjs');
  const {assertMaintenanceOwner,HANDOFF_CLASS,WRITER_ID}=await import('../scripts/database-handoff-gate.mjs');
  const connect=()=>new pg.Client({connectionString:url});
  const trial=async (fault='none')=>{
   const client=connect(),peer=connect();
   let extra,observed=false;
   try{
    const proof=await withMaintenanceSession(client,identity.database,session=>
     withMaintenanceTableFence(client,session,fence=>withExclusiveDesktopReview(client,fence,async scope=>{
      const assertCurrent=async()=>{
       if(!peer.processID||observed)return true;
       const q=await client.query("SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='advisory' AND classid=$2 AND objid=$3 AND granted",[peer.processID,HANDOFF_CLASS,WRITER_ID]);
       if(!q.rowCount)return true;
       observed=true;
       if(fault==='loss')return false;
       if(fault==='other'){extra=connect();await extra.connect();}
       if(fault==='disconnect')await peer.end();
       if(fault==='read-only'){
        await assert.rejects(peer.query('CREATE TABLE public.forbidden_fixture(id integer)'),{code:'25006'});
       }
       if(fault==='blocked-write'){
        await peer.query("SET LOCAL lock_timeout='250ms'");
        assert.equal((await peer.query('SHOW transaction_read_only')).rows[0].transaction_read_only,'on');
        await assert.rejects(peer.query("UPDATE public.products SET quantity=quantity-1"),{code:'55P03'});
       }
       return true;
      };
      const result=await probeHeldWriter({client,scope,expected:identity,incident:held,receipt:multi.report,
       createClient:()=>peer,assertCurrent});
      assert.deepEqual(await assertMaintenanceOwner(client),session.owner);
      return result;
     })));
    assert.equal(observed,true);
    return proof;
   }finally{
    if(extra)await extra.end();
    assert.equal(observed,true,'fault must be reached after writer transfer');
   }
  };
  for(const fault of ['loss','other','disconnect','read-only','blocked-write']){
   await t.test(fault,async()=>{
    await assert.rejects(trial(fault),err=>err.code!=='ERR_ASSERTION');
    assert.equal((await check()).delivery,'no-uncertain-send-observed');
   });
  }
  const proof=await trial();
  assert.equal(proof.writerReclaimed,true);
  for(const field of ['approvalGranted','startupAllowed','recoveryAllowed','automaticReplayAllowed','operationalReady','businessTrafficAllowed','accountingVerified'])assert.equal(proof[field],false);
  assert.equal((await check()).delivery,'no-uncertain-send-observed');
 });
 const verified=await check();
 assert.equal(verified.delivery,'no-uncertain-send-observed');
 assert.equal(verified.independentReviewRequired,true);
 assert.equal(verified.activity,'unsettled-or-unknown');
 for(const k of ['startupAllowed','recoveryAllowed','automaticReplayAllowed','approvalGranted','operationalReady'])
  assert.equal(verified[k],false);
 await assert.rejects(check({assertStopped:async()=>false}));
 await assert.rejects(check({expected:{...identity,systemIdentifier:'0'}}));
 await assert.rejects(check({incident:multi.incident}));
 let count=0;
 await assert.rejects(check({snapshot:async()=>({receipt:multi.report,revision:++count})}));
 await assert.rejects(check({snapshot:async()=>({receipt:report})}));
 const other=new pg.Client({connectionString:url});
 await other.connect();
 try{
  await other.query("UPDATE ars_customer_email_attempts SET state='uncertain'");
  await other.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const changed=await fixture(t,await fingerprintPublicTables(other));
  await other.query('ROLLBACK');
  await other.end();
  const uncertain=await check({snapshot:async()=>({receipt:changed.report})});
  assert.equal(uncertain.delivery,'review-delivery');
  assert.equal(uncertain.automaticReplayAllowed,false);
 }finally{await other.end();}
 const last=new pg.Client({connectionString:url});
 await last.connect();
 t.after(()=>last.end());
 await last.query("UPDATE ars_customer_email_attempts SET state='accepted'");
 const finalRun=()=>comparePackedCredit(last,multi.root,multi.incident,identity);
 assert.equal(await finalRun(),'packed-credit-compared');
 await last.query("UPDATE ars_invoice_requests SET fingerprint='changed' WHERE id='three'");
 assert.equal(await finalRun(),'unconfirmed');
 await last.query("DROP TABLE ars_gl_journals");
 assert.equal(await finalRun(),'unconfirmed');
 assert.equal((await last.query('SELECT 1')).rowCount,1);
});
