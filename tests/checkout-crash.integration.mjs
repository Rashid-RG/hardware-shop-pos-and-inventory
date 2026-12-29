// CI-only crash rehearsal. The parent owns a private Postgres container and
// each worker starts with a fresh application pool. No installed runtime.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {writeSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import pg from 'pg';

const env=process.env;
if(env.GITHUB_ACTIONS!=='true'||!['refs/heads/codex/windows-erp-resume-test','refs/heads/codex/ars-117-recovery-test','refs/heads/codex/ars-118-recovery-test','refs/heads/codex/ars-119-draft-recovery-test','refs/heads/codex/ars-119-durable-recovery-test','refs/heads/codex/ars-1110-registered-recovery-test','refs/heads/codex/ars-1111-awake-timeout-test','refs/heads/codex/ars-1111-packed-credit-review-test','refs/heads/codex/ars-1112-single-owner-recovery-test'].includes(env.GITHUB_REF)||
   env.RUNNER_ENVIRONMENT!=='github-hosted'||env.ARS_CHECKOUT_CRASH_CI!=='1'||env.ARS_RUNTIME_ROOT)
 throw Error('Requires the isolated TEST workflow');

const shopId='crash-shop',cash='4bbff0a2-2c72-4e55-a6fb-8a7893ad51be';
const sale={
 id:'crash-invoice',shopId,date:'2026-06-01T10:00:00Z',customerId:'buyer',customerName:'CI Buyer',
 cashierName:'CI Manager',items:[{productId:'bolt',productName:'Bolt',quantity:2,sellingPrice:100,
 costPrice:50,discount:0,discountAmount:0}],subtotal:200,tax:0,discountAmount:0,total:200,
 paymentMethod:'Cash',paymentStatus:'PAID',cashReceived:250,changeDue:50,status:'Completed'
};
const request={actor:'CI Manager',fingerprint:'ci-original-request'};
const payment={destinationAccountId:cash,recordedBy:request.actor,effectiveDate:'2026-06-01'};

async function verify(db,posted){
 const {rows:[row]}=await db.query(`SELECT
  (SELECT count(*)::int FROM sales_transactions) AS invoices,
  (SELECT count(*)::int FROM sales_transaction_items) AS items,
  (SELECT count(*)::int FROM ars_invoice_requests) AS requests,
  (SELECT count(*)::int FROM stock_logs) AS logs,
  (SELECT count(*)::int FROM ars_financial_movements WHERE movement_kind='Invoice Payment') AS payments,
  (SELECT coalesce(sum(amount),0)::int FROM ars_financial_movements WHERE account_id=$1) AS balance,
  (SELECT quantity::int FROM products WHERE id='bolt') AS stock,
  (SELECT credit_balance::int FROM customers WHERE id='buyer') AS credit,
  (SELECT invoice_number FROM sales_transactions WHERE id=$2) AS number,
  (SELECT last_number::int FROM ars_invoice_counter WHERE id='sales') AS counter`,[cash,sale.id]);
 const n=Number(posted);
 assert.deepEqual(row,{invoices:n,items:n,requests:n,logs:n,payments:n,balance:200*n,
  stock:10-2*n,credit:0,number:posted?'ARS-INV-26-10010':null,counter:posted?10010:null});
}

async function worker(phase){
 assert.match(env.ARS_CRASH_PORT,/^[0-9]{1,5}$/);
 assert.match(env.ARS_CRASH_PASSWORD,/^[a-f0-9-]{36}$/);
 env.DATABASE_URL='postgresql://postgres:'+env.ARS_CRASH_PASSWORD+'@127.0.0.1:'+env.ARS_CRASH_PORT+'/checkout_crash_ci';
 const {pool,initDbTables,checkoutTransaction}=await import('../backend/db.ts');
 const {initFinancialAccounts,createFinancialAccount}=await import('../backend/financialAccounts.ts');
 const post=(proof=request)=>checkoutTransaction(structuredClone(sale),'Store Manager','CI Shop',undefined,payment,proof);
 try{
  assert.equal((await pool.query('SELECT current_database() AS db')).rows[0].db,'checkout_crash_ci');
  if(phase==='seed'){
   await initDbTables();
   await initFinancialAccounts(pool);
   await createFinancialAccount(pool,{id:cash,shopId,name:'CI cash',kind:'Office Cash',recordedBy:request.actor});
   await pool.query(`INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description)
    VALUES ('bolt','crash-shop','Bolt','CI-BOLT','CI','Hardware',50,100,10,2,'None','Test');
    INSERT INTO customers(id,shop_id,name,credit_limit,credit_balance)
    VALUES ('buyer','crash-shop','CI Buyer',5000,0)`);
   await verify(pool,false);
   return;
  }
  if(phase==='reconcile'){
   await verify(pool,true);
   const duplicates=await Promise.all([post(),post()]);
   assert.deepEqual(duplicates.map(r=>r.replayed),[true,true]);
   await assert.rejects(post({...request,fingerprint:'changed'}),/identifier already used/);
   await verify(pool,true);
   return;
  }
  assert.ok(['before','after'].includes(phase));
  // A new process must see no trace of the interrupted first attempt.
  await verify(pool,false);
  const connect=pool.connect.bind(pool);
  pool.connect=async()=>{
   const client=await connect();
   const query=client.query.bind(client);
   client.query=async(sql,...args)=>{
    if(sql!=='COMMIT')return query(sql,...args);
    // Inspect the actual checkout changes inside its still-open transaction.
    await verify({query},true);
    if(phase==='after')await query(sql,...args);
    // Do not return the commit acknowledgement to the checkout caller.
    writeSync(1,'checkout-crash-point-'+phase+'\n');
    process.kill(process.pid,'SIGKILL');
   };
   return client;
  };
  await post();
  assert.fail('Checkout unexpectedly returned');
 }finally{await pool.end();}
}

async function rehearse(){
 const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:30000}).trim();
 const password=randomUUID();
 const id=docker('run','--pull=never','-d','-p','127.0.0.1::5432','-e','POSTGRES_PASSWORD='+password,
  '-e','POSTGRES_DB=checkout_crash_ci','postgres:16-alpine');
 assert.match(id,/^[a-f0-9]{64}$/);
 try{
  async function ready(){
   const address=docker('port',id,'5432/tcp');
   assert.match(address,/^127\.0\.0\.1:\d+$/);
   const port=address.split(':')[1];
   for(let i=0;i<80;i++){
    const client=new pg.Client({host:'127.0.0.1',port:Number(port),user:'postgres',password,
     database:'checkout_crash_ci',connectionTimeoutMillis:1000});
    try{await client.connect();}
    catch(error){await client.end().catch(()=>{});if(i===79)throw error;await wait(250);continue;}
    try{
     const {rows:[settings]}=await client.query("SELECT current_setting('fsync') AS fsync,current_setting('synchronous_commit') AS sync");
     assert.deepEqual(settings,{fsync:'on',sync:'on'});
     return port;
    }finally{await client.end();}
   }
  }
  let port=await ready();
  function run(phase){
   const child=spawnSync(process.execPath,['--import','tsx',fileURLToPath(import.meta.url),phase],{
    env:{...env,ARS_CRASH_PORT:port,ARS_CRASH_PASSWORD:password},timeout:30000,encoding:'utf8'});
   if(child.error)throw child.error;
   if(child.stderr)process.stderr.write(child.stderr);
   if(phase==='before'||phase==='after'){
    assert.equal(child.signal,'SIGKILL');
    assert.ok(child.stdout.includes('checkout-crash-point-'+phase));
   }else assert.equal(child.status,0);
   console.log('Verified checkout phase',phase);
  }
  run('seed');
  run('before');
  run('after');
  // No graceful database shutdown. Recover the same private data directory.
  docker('kill','--signal=KILL',id);
  docker('start',id);
  port=await ready();
  run('reconcile');
 }finally{docker('rm','-f','-v',id);}
}
if(process.argv[2])await worker(process.argv[2]);
else await rehearse();
