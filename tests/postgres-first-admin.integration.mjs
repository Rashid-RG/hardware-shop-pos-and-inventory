import {allocateInvoiceNumber} from '../backend/invoiceSeries.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { normalizedHydrationQueries } from '../scripts/normalized-hydration-queries.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { provisionFirstAdmin } from '../scripts/provision-first-admin.mjs';

const sourceUrl = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
if (!['127.0.0.1', 'localhost'].includes(sourceUrl.hostname) || sourceUrl.pathname !== '/hardware_pos_ci') {
  throw new Error('Refusing first-admin setup integration outside isolated CI PostgreSQL.');
}
const { Client } = pg;
const dbName = 'hardware_pos_bootstrap_ci_' + randomUUID().replaceAll('-', '').slice(0, 12);
const adminUrl = new URL(sourceUrl);
adminUrl.pathname = '/postgres';
const scratchUrl = new URL(sourceUrl);
scratchUrl.pathname = '/' + dbName;
let origin = '';
const email = 'ci-first-owner@example.invalid';
const password = 'CI-FirstOwner-Strong-31#';
const admin = new Client({ connectionString: adminUrl.href });

test('first owner setup creates only one PostgreSQL admin and becomes permanently unavailable', { timeout: 120000 }, async () => {
  let child;
  let output = '';
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE "' + dbName + '"');
    child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: scratchUrl.href,
        NODE_ENV: 'production',
        JWT_SECRET: 'ci-bootstrap-key-8c4b2e78d19f3a6c5e7f01b0a4d39567',
        PORT: '0', ARS_LISTEN_HOST: '127.0.0.1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.stderr.on('data', chunk => { output += chunk.toString(); });

    let started = false;
    for (let i = 0; i < 120; i++) {
      if (child.exitCode != null) break;
      const bound = output.match(/Server fully functional on http:\/\/127\.0\.0\.1:(\d+)/);
      if (!bound) { await sleep(300); continue; }
      origin = 'http://127.0.0.1:' + bound[1];
      try {
        const response = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(500) });
        if (response.ok) { started = true; break; }
      } catch {}
      await sleep(300);
    }
    assert.ok(started, 'New database POS startup failed: ' + output.slice(-2000));

    // Opening a newly created company database must never populate example
    // inventory, people, orders or financial records from the old demo.
    const freshProbe = new Client({ connectionString: scratchUrl.href });
    try {
      await freshProbe.connect();
      for (const table of ['users', 'products', 'customers', 'suppliers', 'employees',
        'sales_transactions', 'purchase_orders', 'manual_expenses']) {
        const count = await freshProbe.query('SELECT COUNT(*)::int AS n FROM "' + table + '"');
        assert.equal(count.rows[0].n, 0, 'Unexpected demo rows in fresh table ' + table);
      }
      const shop = await freshProbe.query("SELECT store_name FROM store_settings WHERE id='default'");
      assert.equal(shop.rows[0]?.store_name, 'ARS Distributors');
    } finally {
      await freshProbe.end().catch(() => {});
    }


    const status = await fetch(origin + '/api/auth/setup-status');
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(),{setupRequired:true});
    const legacy=await fetch(origin+'/api/auth/setup-license',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    assert.equal(legacy.status,404);

    const bad = await fetch(origin + '/api/auth/setup-admin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'First Owner', email, password: 'short', confirmPassword: 'short' }),
    });
    assert.equal(bad.status, 400);

    const business={name:'Hilltop Hardware',phone:'+94 11 000 0000, 0770000000, 0110000001',address:'Sample Road',invoicePrefix:'HILL'};
    const logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4AWMU0bD5n7IgigEADFEC18ZkeFYAAAAASUVORK5CYII=';
    const request = (businessLogo=logo) => fetch(origin + '/api/auth/setup-admin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'First Owner', email, password, confirmPassword: password, business:{...business,email:"billing@example.invalid"}, businessLogo }),
    });
    assert.equal((await request('https://example.invalid/logo.png')).status,400);
    const created = await request();
    assert.equal(created.status, 201, 'Setup should succeed: ' + output.slice(-1200));
    assert.equal((await created.json()).success, true);

    const verifyShop=new Client({connectionString:scratchUrl.href});
    try{
      await verifyShop.connect();
      const {rows:[shop]}=await verifyShop.query("SELECT * FROM store_settings WHERE id='default'");
      assert.equal(shop.store_name,business.name);
      assert.equal(shop.store_address,business.address);
      assert.equal(shop.store_phone,business.phone);
      assert.equal(shop.shop_profiles[0].invoiceCompanyMeta.supportEmail,'billing@example.invalid');
      assert.equal(shop.invoice_prefix,business.invoicePrefix);
      assert.equal(shop.logo_url,logo);
      assert.equal(shop.shop_profiles[0].logoUrl,logo);
      assert.equal(shop.shop_profiles[0].profileInvoiceSeries,true);
      // Test real allocation without issuing or retaining an invoice.
      await verifyShop.query('BEGIN');
      try{
        const when='2026-12-31T20:00:00Z';
        assert.equal(await allocateInvoiceNumber(verifyShop,'shop-main',when),'HILL-27-10010');
        assert.equal(await allocateInvoiceNumber(verifyShop,'shop-main',when),'HILL-27-10011');
      }finally{await verifyShop.query('ROLLBACK');}
      assert.equal((await verifyShop.query("SELECT 1 FROM ars_invoice_counter WHERE id='sales'")).rowCount,0);
      assert.equal(shop.shop_profiles.length,1);
      assert.equal(shop.shop_profiles[0].id,'shop-main');
      for(const [k,v] of Object.entries(business))assert.equal(shop.shop_profiles[0][k],v);
    }finally{await verifyShop.end();}
    const statusAfter = await fetch(origin + '/api/auth/setup-status');
    assert.equal((await statusAfter.json()).setupRequired, false);
    const retry = await request();
    assert.equal(retry.status, 409, 'Setup must reject all attempts when any user exists');

    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, shopId: 'shop-main' }),
    });
    assert.equal(login.status, 200, output.slice(-1400));
    const data = await login.json();
    assert.equal(data.user.role, 'Super Admin');
    assert.ok(data.token);

    // ARS importer and partnership modules must behave against real isolated
    // PostgreSQL tables with an authenticated administrator.
    const authorized = (method = 'GET', body) => ({
      method,
      headers: { Authorization: 'Bearer ' + data.token, 'X-Shop-Id': 'shop-main',
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal((await fetch(origin + '/api/admin/test-subscription')).status,401);
    const subscriptionUrl=origin+'/api/admin/test-subscription';
    assert.equal((await fetch(subscriptionUrl,authorized())).status,403,'Scoped administrator cannot access global licensing');
    const ownerLogin=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
    assert.equal(ownerLogin.status,200);
    const ownerToken=(await ownerLogin.json()).token;
    const enrollment=await fetch(subscriptionUrl,{headers:{Authorization:'Bearer '+ownerToken}});
    assert.equal(enrollment.status,200);
    assert.deepEqual(await enrollment.json(),{state:'not-enrolled'});
    const anonymousPartners = await fetch(origin + '/api/ars/partners');
    assert.equal(anonymousPartners.status, 401, 'Partner financial data must require authentication');
    const firstPartner = await fetch(origin + '/api/ars/partners', authorized('POST', {
      name: 'Test Import Partner 1', ownershipPercent: 60,
    }));
    assert.equal(firstPartner.status, 201, await firstPartner.text().then(t => 'Partner create failed: ' + t));
    // Check partnership transaction does not infer additional owners or shares.
    const firstPartnerId = (await (await fetch(origin + '/api/ars/partners', authorized())).json()).partners[0].id;
    const partnerCapital = await fetch(origin + '/api/ars/partner-capital', authorized('POST', {
      partnerId: firstPartnerId, entryType: 'Contribution', amountLkr: 5000.25,
      reference: 'CI-BANK-REF-01', note: 'Test funding only', entryDate: '2026-11-22',
    }));
    assert.equal(partnerCapital.status, 201, 'Authenticated capital insert failed');
    const capitalResponse = await fetch(origin + '/api/ars/partners', authorized());
    const partnerLedger = await capitalResponse.json();
    assert.equal(partnerLedger.partners.length, 1);
    assert.equal(partnerLedger.entries.length, 1);
    assert.equal(partnerLedger.entries[0].reference, 'CI-BANK-REF-01');
    const excessiveShares = await fetch(origin + '/api/ars/partners', authorized('POST', {
      name: 'Second Partner', ownershipPercent: 50,
    }));
    assert.equal(excessiveShares.status, 409, 'Total ownership must never exceed 100%');
    const nonexistentShipment = await fetch(origin + '/api/ars/import-shipments', authorized('POST', {
      purchaseOrderId: 'no-such-order', shipmentReference: 'TEST-BL-01',
      currency: 'CNY', exchangeRateLkr: 45, freightLkr: 300,
      customsLkr: 50, clearanceLkr: 25,
    }));
    assert.equal(nonexistentShipment.status, 409, 'Shipments must reference a valid open purchase order');
    const shipments = await fetch(origin + '/api/ars/import-shipments', authorized());
    assert.equal(shipments.status, 200);
    assert.deepEqual(await shipments.json(), []);

    const scratch = new Client({ connectionString: scratchUrl.href });
    try {
      await scratch.connect();
      await assert.rejects(
        provisionFirstAdmin(scratch, {
          name: 'Unexpected second owner', email: 'second-owner@example.invalid',
          password: 'Second-Strong-Owner-2026#',
        }),
        /First administrator already exists/,
        'Console provisioning must honor the same permanent one-owner bootstrap rule',
      );
      const result = await scratch.query('SELECT email, role FROM users');
      assert.equal(result.rowCount, 1);
      assert.equal(result.rows[0].email, email);
      assert.equal(result.rows[0].role, 'Super Admin');

      // Reproduce the actual Windows defect against PostgreSQL, using the
      // same statements extracted from the enrollment routes. The scratch
      // database is discarded and no SMTP provider is contacted.
      const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
      const statement=(prefix)=>{
        const found=source.split('\n').filter(line=>line.includes('"'+prefix));
        assert.ok(found.length>=1,'Missing source statement: '+prefix);
        return prefix+found[0].split('"'+prefix)[1].split('"')[0];
      };
      await scratch.query('BEGIN');
      try{
        await scratch.query("UPDATE users SET created_at='2026-12-10 11:15:43.748755+00' WHERE email=$1",[email]);
        const account=(await scratch.query('SELECT id,password_hash FROM users WHERE email=$1',[email])).rows[0];
        const timestamp=(await scratch.query(statement("SELECT id,created_at::text AS created_at FROM users WHERE id=$1"),[account.id,email,account.password_hash])).rows[0].created_at;
        assert.equal(typeof timestamp,'string');
        assert.match(timestamp,/\.748755/);
        const hydrated=(await scratch.query(normalizedHydrationQueries[0])).rows[0];
        assert.equal(hydrated.created_at_exact,'2026-12-10T11:15:43.748755Z');
        assert.equal(hydrated.created_at.toISOString(),'2026-12-10T11:15:43.748Z');
        assert.equal((await scratch.query('SELECT $1::timestamptz=$2::timestamptz AS exact',[hydrated.created_at_exact,timestamp])).rows[0].exact,true);
        const challenge=randomUUID(),revision=randomUUID(),authRevision='a'.repeat(64),digest='b'.repeat(64);
        const requested=await scratch.query(statement("INSERT INTO ars_business_email_verification("),[account.id,timestamp,email,authRevision,challenge,digest]);
        assert.equal(requested.rowCount,1);
        const verified=await scratch.query(statement("SELECT digest FROM ars_business_email_verification"),[account.id,timestamp,email,authRevision,challenge]);
        assert.equal(verified.rows[0].digest,digest);
        const published=await scratch.query(statement("INSERT INTO ars_business_email_owner("),[account.id,timestamp,email,revision]);
        assert.equal(published.rowCount,1);
        const exact=async()=> (await scratch.query("SELECT count(*)::int AS n FROM ars_business_email_owner o JOIN users u ON u.id=o.user_id AND u.created_at=o.user_created_at AND u.email=o.email WHERE o.id='owner' AND o.enabled AND u.role='Super Admin'")).rows[0].n;
        assert.equal(await exact(),1);
        // A millisecond-truncated legacy value must fail exact ownership and
        // only qualify as a repair candidate, never as a verified owner.
        await scratch.query("UPDATE ars_business_email_owner SET user_created_at=date_trunc('milliseconds',user_created_at) WHERE id='owner'");
        assert.equal(await exact(),0);
        const findRepair=statement("SELECT o.revision,o.user_created_at::text AS stored_created_at");
        const candidate=(await scratch.query(findRepair,[account.id,email])).rows[0];
        assert.equal(candidate.revision,revision);
        assert.equal(candidate.exact_created_at,timestamp);
        assert.equal((await scratch.query(findRepair,[account.id,'other@example.invalid'])).rowCount,0);
        await scratch.query("UPDATE ars_business_email_owner SET user_created_at=user_created_at-interval '1 second' WHERE id='owner'");
        assert.equal((await scratch.query(findRepair,[account.id,email])).rowCount,0);
        await scratch.query("UPDATE ars_business_email_owner SET user_created_at=$1 WHERE id='owner'",[candidate.stored_created_at]);
        const repairSql=statement("UPDATE ars_business_email_owner SET revision=$1,verified_at=NOW(),user_created_at=$3");
        // Precision repair retains the original external intent identity.
        const args=[revision,revision,candidate.exact_created_at,candidate.stored_created_at,account.id,email];
        assert.equal((await scratch.query(repairSql,[...args.slice(0,3),'2026-12-10 11:15:43.747+00',...args.slice(4)])).rowCount,0,'Wrong original timestamp cannot repair');
        assert.equal((await scratch.query(repairSql,[...args.slice(0,5),'other@example.invalid'])).rowCount,0,'Wrong owner cannot repair');
        assert.equal(await exact(),0);
        assert.equal((await scratch.query(repairSql,args)).rowCount,1);
        assert.equal(await exact(),1,'Repair must restore the exact original timestamp');
        assert.equal((await scratch.query(repairSql,args)).rowCount,0,'Repair cannot replay');
        assert.equal((await scratch.query(findRepair,[account.id,email])).rowCount,0,'Exact owner no longer qualifies for precision repair');
      }finally{await scratch.query('ROLLBACK');}
    } finally {
      await scratch.end().catch(() => {});
    }
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      for (let i = 0; i < 40 && child.exitCode === null; i++) await sleep(100);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    // Delete only the test database created by this exact test.
    await admin.query('DROP DATABASE IF EXISTS "' + dbName + '" WITH (FORCE)').catch(() => {});
    await admin.end();
  }
});
