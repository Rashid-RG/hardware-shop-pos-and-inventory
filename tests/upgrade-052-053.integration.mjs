import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const base = 'postgresql://postgres:ci-test-only-password@127.0.0.1:5432/';
const container = process.env.ARS_UPGRADE_CONTAINER;
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REF !== 'refs/heads/codex/windows-erp-resume-test'
    || process.env.DATABASE_URL !== base + 'hardware_pos_ci' || process.env.ARS_RUNTIME_ROOT
    || !/^[a-f0-9]{64}$/.test(container || '')) {
  throw Error('Upgrade rehearsal requires the isolated TEST Actions database service.');
}
const previous = '../.ars-previous-052/';
const version = root => JSON.parse(readFileSync(new URL(root + 'package.json', import.meta.url))).version;
assert.equal(version(previous), '1.0.52');
assert.equal(version('../'), '1.0.53');
assert.equal(execFileSync('git', ['-C', '.ars-previous-052', 'rev-parse', 'HEAD'], {encoding:'utf8'}).trim(),
  '0702c33ac94da2bb69dc61c53e1e221faff67dd1');

const randomKey = () => randomBytes(32).toString('hex');
const date = '2026-06-01T10:00:00Z';

async function seed(db, hash) {
  await db.initDbTables();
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
    const {rows} = await db.query(`SELECT to_jsonb(t)::text AS record FROM public."${tablename}" t ORDER BY 1`);
    if (rows.length) result[tablename] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }
  for (const name of ['users','store_settings','products','customers','sales_transactions','sales_transaction_items',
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

test('v1.0.52 checkout and ledger survive failed migration, retry, restart and independent restore', async t => {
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
    assert.deepEqual(await snapshot(next.pool),before);
  }
  const user = (await next.pool.query("SELECT password_hash FROM users WHERE id='admin'")).rows[0];
  assert.ok(await bcrypt.compare(password,user.password_hash));
  const {allocateInvoiceNumber} = await import('../backend/invoiceSeries.mjs');
  const client = await next.pool.connect();
  try {
    await client.query('BEGIN');
    assert.equal(await allocateInvoiceNumber(client,'shop',date),'ARS-INV-26-10011');
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  execFileSync('docker',['exec','-i',container,'pg_restore','--exit-on-error','--no-owner','-U','postgres','-d',restored],{input:dump});
  const copy = new pg.Client({connectionString:base + restored});
  await copy.connect();
  try { assert.deepEqual(await snapshot(copy),before); }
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
