import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const base = 'postgresql://postgres:ci-test-only-password@127.0.0.1:5432/';
const container = process.env.ARS_UPGRADE_CONTAINER;
const ownerTest = process.env.GITHUB_REF === 'refs/heads/codex/ars-1119-services-test';
const awakeTest = ownerTest || ['refs/heads/codex/ars-1111-awake-timeout-test','refs/heads/codex/ars-1111-packed-credit-review-test'].includes(process.env.GITHUB_REF);
const registeredTest = awakeTest || process.env.GITHUB_REF === 'refs/heads/codex/ars-1110-registered-recovery-test';
const draftRecoveryTest = registeredTest || ['refs/heads/codex/ars-119-draft-recovery-test','refs/heads/codex/ars-119-durable-recovery-test'].includes(process.env.GITHUB_REF);
const availabilityTest = draftRecoveryTest || process.env.GITHUB_REF === 'refs/heads/codex/ars-118-recovery-test';
const recoveryTest = availabilityTest || process.env.GITHUB_REF === 'refs/heads/codex/ars-117-recovery-test';
const wakeTest = recoveryTest || process.env.GITHUB_REF === 'refs/heads/codex/ars-116-sleep-resume-test';
if (process.env.GITHUB_ACTIONS !== 'true' || (!wakeTest && process.env.GITHUB_REF !== 'refs/heads/codex/windows-erp-resume-test')
    || process.env.DATABASE_URL !== base + 'hardware_pos_ci' || process.env.ARS_RUNTIME_ROOT
    || !/^[a-f0-9]{64}$/.test(container || '')) {
  throw Error('Upgrade rehearsal requires the isolated TEST Actions database service.');
}
// Keep the historical rehearsal pinned. The wake branch uses the actual
// published Windows source and the last Dell TEST source in separate processes.
const from = wakeTest ? process.env.ARS_UPGRADE_FROM : '1.0.52';
assert.ok(from === '1.0.52' || from === '1.1.5' || (registeredTest && from === '1.1.9') || (awakeTest && from === '1.1.10') || (ownerTest && ['1.1.12','1.1.13','1.1.14','1.1.15','1.1.16','1.1.17','1.1.18','1.1.19','1.1.20','1.1.21'].includes(from)));
const directory = from === '1.1.21' ? '.ars-previous-1121' : from === '1.1.20' ? '.ars-previous-1120' : from === '1.1.19' ? '.ars-previous-1119' : from === '1.1.18' ? '.ars-previous-1118' : from === '1.1.17' ? '.ars-previous-1117' : from === '1.1.16' ? '.ars-previous-1116' : from === '1.1.15' ? '.ars-previous-1115' : from === '1.1.14' ? '.ars-previous-1114' : from === '1.1.13' ? '.ars-previous-1113' : from === '1.1.12' ? '.ars-previous-1112' : from === '1.1.10' ? '.ars-previous-1110' : from === '1.1.9' ? '.ars-previous-119' : from === '1.1.5' ? '.ars-previous-115' : '.ars-previous-052';
const expectedCommit = from === '1.1.21' ? '0af9fc75c2fa5096198d7c62b678a81ed56d55e5' : from === '1.1.20' ? '256ac3f71d38b0d0d99970cccff806c640b1ebe3' : from === '1.1.19' ? '41fdfd278d5a050b07dee2fec567c62bba5907a7' : from === '1.1.18' ? '68f25afd06298268f959d350a4a680f5e800239b' : from === '1.1.17' ? '45c96835f663e65cfb8248e9794702c0a56eb10c' : from === '1.1.16' ? '2b6d7999ea2244727b8561bed0c1469f7c05346f' : from === '1.1.15' ? 'ae0db7e74c18626618aa5839e36f4c514eeeccec' : from === '1.1.14' ? '01eb0327fe899c90d023bbf01df7107e5d404250' : from === '1.1.13' ? '43dcbbf704ef13e48dc29ebe30b89a00d682962d'
  : from === '1.1.12' ? '6bb669c64b1c08c2398fe14524803c376e22bcd9'
  : from === '1.1.10' ? 'dd574afeb8d9cf42e74ea6b429cf418b596615de'
  : from === '1.1.9' ? 'baab4fbce54625004a6f28709a4974288d448578'
  : from === '1.1.5' ? '04c08c3af4c0e987167922ed0fda61bea5a12ba0'
  : wakeTest ? 'c68597f08df6c706b57a0e057528d84f983023a6' : '0702c33ac94da2bb69dc61c53e1e221faff67dd1';
const previous = '../' + directory + '/';
const target = ownerTest ? '1.1.22' : awakeTest ? '1.1.11' : registeredTest ? '1.1.10' : draftRecoveryTest ? '1.1.9' : availabilityTest ? '1.1.8' : recoveryTest ? '1.1.7' : wakeTest ? '1.1.6' : '1.0.53';
const version = root => JSON.parse(readFileSync(new URL(root + 'package.json', import.meta.url))).version;
assert.equal(version(previous), from);
assert.equal(version('../'), target);
assert.equal(execFileSync('git', ['-C', directory, 'rev-parse', 'HEAD'], {encoding:'utf8'}).trim(),expectedCommit);

const randomKey = () => randomBytes(32).toString('hex');
const date = '2026-06-01T10:00:00Z';

async function seed(db, hash) {
  await db.initDbTables();
  const {initFinancialAccounts}=await import(previous+'backend/financialAccounts.ts');
  await initFinancialAccounts(db.pool);
  await db.pool.query("INSERT INTO users(id,email,name,role,password_hash) VALUES ('admin','owner@example.invalid','CI Owner','Super Admin',$1)", [hash]);
  await db.pool.query(`
    INSERT INTO store_settings(id,tax_rate,store_name,currency,invoice_prefix,active_shop_id,shop_profiles)
      VALUES ('default',0,'CI Hardware','LKR','ARS-INV','shop','[{"id":"shop","name":"CI Hardware"}]');
    INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description)
      VALUES ('bolt','shop','Bolt','CI-1','CI','Hardware',50,100,10,2,'None','Fixture');
    INSERT INTO customers(id,shop_id,name,email,credit_limit,credit_balance)
      VALUES ('buyer','shop','Test Buyer','buyer@example.invalid',5000,0);
  `);
  const sale = {
    id:'sale',shopId:'shop',date,customerId:'buyer',customerName:'Test Buyer',cashierName:'CI Owner',
    items:[{productId:'bolt',productName:'Bolt',quantity:2,sellingPrice:100,costPrice:50,discount:0,discountAmount:0}],
    subtotal:200,tax:0,discountAmount:0,total:200,paymentMethod:'Cash',paymentStatus:'PAID',
    cashReceived:200,changeDue:0,status:'Completed'
  };
  await db.checkoutTransaction(sale,'Super Admin','CI Hardware');
  assert.equal(sale.invoiceNumber,'ARS-INV-26-10010');
  assert.equal(Number((await db.pool.query("SELECT quantity FROM products WHERE id='bolt'")).rows[0].quantity),8);
  // Receive stock, sell on credit and collect part of the outstanding
  // balance locally. All these rows must survive both migrations and restore.
  await db.pool.query("INSERT INTO suppliers(id,shop_id,name,company_name,phone) VALUES ('supplier','shop','CI Supplier','CI Company','0700000000')");
  await db.createPurchaseOrder({
    id:'purchase',shopId:'shop',poNumber:'PO-01',date,supplierId:'supplier',supplierName:'CI Supplier',
    status:'Pending',items:[{productId:'bolt',productName:'Bolt',quantity:5,costPrice:50}],total:250
  });
  const quantity=async()=>Number((await db.pool.query("SELECT quantity FROM products WHERE id='bolt'")).rows[0].quantity);
  assert.equal(await quantity(),8);
  await db.receivePurchaseOrder('purchase','shop','CI Owner');
  await assert.rejects(db.receivePurchaseOrder('purchase','shop','CI Owner'),/already received/);
  assert.equal(await quantity(),13);
  const credit={id:'credit-sale',shopId:'shop',date,customerId:'buyer',customerName:'Test Buyer',cashierName:'CI Owner',
    items:[{productId:'bolt',productName:'Bolt',quantity:3,sellingPrice:100,costPrice:50,discount:0,discountAmount:0}],
    subtotal:300,tax:0,discountAmount:0,total:300,paymentMethod:'Credit Account',paymentStatus:'CREDIT SALE',status:'Completed'};
  await db.checkoutTransaction(credit,'Super Admin','CI Hardware');
  assert.equal(credit.invoiceNumber,'ARS-INV-26-10011');
  assert.equal(await quantity(),10);
  const debt=async()=>Number((await db.pool.query("SELECT credit_balance FROM customers WHERE id='buyer'")).rows[0].credit_balance);
  assert.equal(await debt(),300);
  await db.addCustomerCreditPayment({id:'receipt',shopId:'shop',customerId:'buyer',customerName:'Test Buyer',
    amount:125,date:'2026-06-01',paymentMethod:'Bank Transfer',note:'CI collection',createdBy:'CI Owner'});
  assert.equal(await debt(),175);
  // One batch keeps both lines inside the same transaction for deferred balance checks.
  await db.pool.query(`
    BEGIN;
    INSERT INTO ars_gl_accounts(shop_id,code,name,kind,active)
      VALUES ('gl','1000','Cash','Asset',true),('gl','3000','Capital','Equity',true);
    INSERT INTO ars_gl_cutover(shop_id,cutover_date,evidence,approved_by,posting_enabled)
      VALUES ('gl','2026-01-01','CI sample','CI',true);
    INSERT INTO ars_gl_journals(shop_id,id,posting_date,source_kind,source_id,description,recorded_by)
      VALUES ('gl','balanced','2026-01-01','Test','balanced','CI fixture','CI');
    INSERT INTO ars_gl_lines(shop_id,journal_id,line_no,account_code,debit,credit)
      VALUES ('gl','balanced',1,'1000',10.10,0),('gl','balanced',2,'3000',0,10.10);
    COMMIT;
  `);
}

// Compare every populated table, including any newly queued messages. Keep row data out of logs.
async function snapshot(db) {
  const tables = await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
  const result = {};
  for (const {tablename} of tables.rows) {
    assert.match(tablename,/^[a-z0-9_]+$/i);
    // Normalize only missing, new nullable fields on legacy schemas. The actual
    // values win on upgraded schemas, so any non-null default still fails.
    const defaults=tablename==='customers'?{billing_mode:null}:tablename==='products'?{sale_rules:null}:{};
    const {rows} = await db.query(`SELECT ($1::jsonb || to_jsonb(t))::text AS record FROM public."${tablename}" t ORDER BY 1`,[JSON.stringify(defaults)]);
    if (rows.length) result[tablename] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }
  for (const name of ['users','store_settings','products','customers','sales_transactions','sales_transaction_items',
    'suppliers','purchase_orders','purchase_order_items','customer_credit_payments',
    'stock_logs','activity_logs','ars_invoice_counter','ars_gl_journals','ars_gl_lines']) assert.ok(result[name],name);
  return result;
}

async function interruptMigration(db) {
  const connect = db.pool.connect;
  let injected = false;
  db.pool.connect = async function () {
    const client = await connect.call(this);
    const query = client.query;
    client.query = function (sql,...args) {
      if (sql !== 'COMMIT') return query.call(this,sql,...args);
      this.query = query;
      injected = true;
      return query.call(this,"UPDATE store_settings SET store_name='must roll back'; SELECT 1/0");
    };
    return client;
  };
  try {
    await assert.rejects(db.initDbTables(),{code:'22012'});
    assert.ok(injected);
  } finally {
    db.pool.connect = connect;
  }
}

test(`v${from} to v${target} checkout and ledger survive failed migration, retry, restart and independent restore`, async t => {
  const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('Offline TEST shop');});
  const {default:pg} = await import('pg');
  const {default:bcrypt} = await import('bcryptjs');
  const admin = new pg.Client({connectionString:process.env.DATABASE_URL});
  await admin.connect();
  t.after(() => admin.end());
  // Only CREATE generated databases. Actions discards the entire service after this job.
  const name = 'ars_upgrade_' + randomBytes(12).toString('hex');
  const restored = name + '_restore';
  await admin.query('CREATE DATABASE ' + name);
  await admin.query('CREATE DATABASE ' + restored);
  process.env.DATABASE_URL = base + name;
  const old = await import(previous + 'backend/db.ts');
  const password = randomKey();
  let before;
  try {
    assert.equal((await old.pool.query('SELECT current_database() AS db')).rows[0].db,name);
    await seed(old,await bcrypt.hash(password,10));
    before = await snapshot(old.pool);
  } finally {
    await old.pool.end();
  }
  const dump = execFileSync('docker',['exec',container,'pg_dump','-U','postgres','-Fc',name],{maxBuffer:16*1024*1024});
  const next = await import('../backend/db.ts');
  t.after(() => next.pool.end());
  assert.equal((await next.pool.query('SELECT current_database() AS db')).rows[0].db,name);
  await interruptMigration(next);
  assert.deepEqual(await snapshot(next.pool),before);
  for (let i=0;i<2;i++) {
    await next.initDbTables();
    assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM customers WHERE billing_mode IS NOT NULL')).rows[0].n,0);
    assert.equal((await next.pool.query('SELECT count(*)::int AS n FROM products WHERE sale_rules IS NOT NULL')).rows[0].n,0);
    assert.deepEqual(await snapshot(next.pool),before);
  }
  const user = (await next.pool.query("SELECT password_hash FROM users WHERE id='admin'")).rows[0];
  assert.ok(await bcrypt.compare(password,user.password_hash));
  const {allocateInvoiceNumber} = await import('../backend/invoiceSeries.mjs');
  const client = await next.pool.connect();
  try {
    await client.query('BEGIN');
    assert.equal(await allocateInvoiceNumber(client,'shop',date),'ARS-INV-26-10012');
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  const {encryptedReplacement}=await import('./encrypted-replacement-fixture.mjs');
  const legacyKeys=await import(previous+'cloud/account-broker/recovery-envelope.mjs');
  const currentKeys=await import('../cloud/account-broker/recovery-envelope.mjs');
  const credentials={ownerId:'upgrade-owner',recoveryCode:legacyKeys.generateRecoveryCode()};
  const original={password:randomKey(),salt:randomKey(),driveAccountId:'ci-upgrade-drive'};
  const sealed=await legacyKeys.sealRecoveryKeys({...credentials,...original});
  const recoveredDump=await encryptedReplacement(dump,original,()=>currentKeys.openRecoveryKeys(sealed,credentials));
  execFileSync('docker',['exec','-i',container,'pg_restore','--exit-on-error','--no-owner','-U','postgres','-d',restored],{input:recoveredDump});
  const copy = new pg.Client({connectionString:base + restored});
  await copy.connect();
  try {
    assert.deepEqual(await snapshot(copy),before);
    // The restored database must still work with the original release's
    // invoice counter. Undo a simulated checkout and verify the next number
    // again on a fresh connection, without committing any business rows.
    const legacySeries=await import(previous+'backend/invoiceSeries.mjs');
    await copy.query('BEGIN');
    try {
      assert.equal(await legacySeries.allocateInvoiceNumber(copy,'shop',date),'ARS-INV-26-10012');
      assert.equal((await copy.query("UPDATE products SET quantity=quantity-1 WHERE id='bolt' RETURNING quantity::int AS stock")).rows[0].stock,9);
    } finally { await copy.query('ROLLBACK'); }
    const reopened=new pg.Client({connectionString:base+restored});
    await reopened.connect();
    try {
      assert.deepEqual(await snapshot(reopened),before);
      await reopened.query('BEGIN');
      try {
        assert.equal(await legacySeries.allocateInvoiceNumber(reopened,'shop',date),'ARS-INV-26-10012');
      } finally { await reopened.query('ROLLBACK'); }
    } finally { await reopened.end(); }
    assert.deepEqual(await snapshot(copy),before);
    assert.equal(network.mock.callCount(),0);
    assert.equal(Number((await copy.query("SELECT credit_balance FROM customers WHERE id='buyer'")).rows[0].credit_balance),175);
    assert.equal(Number((await copy.query("SELECT quantity FROM products WHERE id='bolt'")).rows[0].quantity),10);
    const restoredAdmin=(await copy.query("SELECT role,password_hash FROM users WHERE id='admin'")).rows[0];
    assert.equal(restoredAdmin.role,'Super Admin');
    assert.ok(await bcrypt.compare(password,restoredAdmin.password_hash));
    assert.equal(await bcrypt.compare(randomKey(),restoredAdmin.password_hash),false);
    assert.equal((await copy.query("SELECT store_name FROM store_settings WHERE id='default'")).rows[0].store_name,'CI Hardware');
  }
  finally { await copy.end(); }
});

test('old recovery envelope, backup schedule and Epson job settings remain readable offline', async () => {
  const old = await import(previous + 'cloud/account-broker/recovery-envelope.mjs');
  const next = await import('../cloud/account-broker/recovery-envelope.mjs');
  const ownerId = 'ci-owner';
  const recoveryCode = old.generateRecoveryCode();
  const keys = {password:randomKey(),salt:randomKey(),driveAccountId:'ci-drive'};
  const envelope = JSON.parse(JSON.stringify(await old.sealRecoveryKeys({ownerId,recoveryCode,...keys})));
  await assert.rejects(next.openRecoveryKeys(envelope,{ownerId,recoveryCode:next.generateRecoveryCode()}));
  const recovered = await next.openRecoveryKeys(envelope,{ownerId,recoveryCode});
  for (const field of Object.keys(keys)) assert.ok(recovered[field] === keys[field],field);
  const status = {phase:'verified',archive:'ars-hardware_pos_ars-20261207-100000-000-'+'a'.repeat(32)+'-v2-with-uploads.dump',
    verifiedAt:'2026-12-07T10:05:00Z'};
  const queue = randomKey();
  for (const root of [previous,'../']) {
    const {installedCloudBackupDecision} = await import(root + 'scripts/installed-cloud-backup-policy.mjs');
    assert.equal(installedCloudBackupDecision(status,Date.parse('2026-12-07T11:00:00Z')).reason,'current');
    assert.equal(installedCloudBackupDecision(status,Date.parse('2026-12-08T11:00:00Z')).reason,'daily-due');
    const printer = await import(root + 'backend/epsonInvoice.mjs');
    assert.ok(printer.validEpsonQueue(queue));
    for (const paper of ['A4','ARS-240x270']) assert.ok(printer.validEpsonPaper(paper));
  }
});
