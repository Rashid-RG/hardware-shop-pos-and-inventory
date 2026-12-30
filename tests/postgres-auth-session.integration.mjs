import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid/invalid');
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/hardware_pos_ci') {
  throw new Error('Refusing authenticated API test outside isolated hardware_pos_ci database.');
}
const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let origin = '';

test('real login, logout and password rotation revoke previous session tokens', { timeout: 120000 }, async () => {
  const suffix = randomUUID();
  const email = 'ci-auth-' + suffix + '@example.invalid';
  const password = 'StrongCI-A1-' + suffix.slice(0, 16);
  const updatedPassword = 'StrongCI-B2-' + suffix.slice(0, 16);
  const userId = 'ci-auth-' + suffix;
  let child;
  let output = '';
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      role TEXT NOT NULL, password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await pool.query(
      'INSERT INTO users (id, email, name, role, password_hash) VALUES ($1,$2,$3,$4,$5)',
      [userId, email, 'CI Login Worker', 'Cashier', bcrypt.hashSync(password, 10)]
    );

    const adminEmail='ci-payroll-admin-'+suffix+'@example.invalid';
    await pool.query('INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,$3,$4,$5)', ['ci-payroll-admin-'+suffix,adminEmail,'CI Payroll Administrator','Super Admin',bcrypt.hashSync(password,10)]);

    child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env, NODE_ENV: 'production', PORT: '0', ARS_LISTEN_HOST: '127.0.0.1',
        PASSWORD_RECOVERY_ENABLED: 'false',
        JWT_SECRET: 'auth_ci_hex_721e5bfc1d3a6e094b9c503e88cc2247',
        ADMIN_PASSWORD: 'admin-CI-28-value-long',
        MANAGER_PASSWORD: 'manager-CI-28-value-long',
        WHOLESALE_MANAGER_PASSWORD: 'wholesale-CI-28-value-long',
        CASHIER_PASSWORD: 'cashier-CI-28-value-long',
        INVENTORY_PASSWORD: 'inventory-CI-28-value-long',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk) => { output += chunk.toString(); });

    let ready = false;
    for (let n = 0; n < 90; n++) {
      if (child.exitCode != null) break;
      const bound = output.match(/Server fully functional on http:\/\/127\.0\.0\.1:(\d+)/);
      if (!bound) { await pause(300); continue; }
      origin = 'http://127.0.0.1:' + bound[1];
      try {
        const res = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(600) });
        if (res.ok) { ready = true; break; }
      } catch {}
      await pause(350);
    }
    assert.ok(ready, 'POS server failed to start: ' + output.slice(-3000));

    // Start through the actual Windows server bootstrap, without relying on backend/db.ts initialization.
    await pool.query('SELECT refund_costing_snapshot FROM stock_logs LIMIT 0');
    const recoveryStatus = await fetch(origin + '/api/auth/recovery-status');
    assert.equal(recoveryStatus.status, 200);
    assert.equal((await recoveryStatus.json()).emailEnabled, false);
    const disabledRecovery = await fetch(origin + '/api/auth/recovery/request', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(disabledRecovery.status, 503, 'Unconfigured email recovery must fail closed');

    const login = async (pass) => fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: pass, shopId: 'shop-main' }),
    });
    const withToken = (token) => ({ Authorization: 'Bearer ' + token });
    const first = await login(password);
    assert.equal(first.status, 200, output.slice(-3000));
    const firstJson = await first.json();
    assert.ok(firstJson.token);
    const valid = await fetch(origin + '/api/profile', { headers: withToken(firstJson.token) });
    assert.equal(valid.status, 200);
    // Packaging mutation endpoints must reject unauthorized roles before touching stock.
    for (const [method,action] of [['PUT','packaging-draft'],['GET','packaging-eligibility'],['POST','packaging-activate'],['PUT','packaging-prices']]) {
      const endpoint=origin+'/api/products/nonexistent-ci-product/'+action;
      const anonymous=await fetch(endpoint,{method});
      assert.equal(anonymous.status,401,action+' requires authentication');
      const forbidden=await fetch(endpoint,{method,headers:withToken(firstJson.token)});
      assert.equal(forbidden.status,403,action+' must reject cashier access');
    }
    // Confidential payroll endpoints must reject anonymous and cashier requests.
    const payrollPaths=['posting-options','policies','policies/effective?period=2026-11','proposals?period=2026-11','statutory-settlements/reconciliation?period=2026-11','statutory-settlements/banks','statutory-settlements/balances?period=2026-11','statutory-settlements?period=2026-11','advances/reconciliation','statutory-settlements/controls','salary-payable/reconciliation','accounting-overview','reconciliation?period=2026-11','monthly-report/pdf?period=2026-11','monthly-report?period=2026-11','payslips/ci-missing/pdf','salary-payments/balances?period=2026-11','salary-payments?period=2026-11','advances','advances/balances','eligibility','eligibility/effective?period=2026-11'];
    const payrollWrites=['policies','policies/ci-missing/review','statutory-settlements','salary-payments','advances','advances/ci-missing/review','advances/ci-missing/disburse','advances/ci-missing/repay','eligibility','eligibility/ci-missing/review','calculate-statutory','calculate','proposals','proposals/ci-missing/review','proposals/ci-missing/post'];
    for(const [method,paths] of [['GET',payrollPaths],['POST',payrollWrites]])for(const path of paths){
      const endpoint=origin+'/api/ars/payroll/'+path;
      const anonymous=await fetch(endpoint,{method});assert.equal(anonymous.status,401,path+' requires authentication');await anonymous.text();
      const forbidden=await fetch(endpoint,{method,headers:{...withToken(firstJson.token),'X-Shop-Id':'shop-main'}});assert.equal(forbidden.status,403,path+' must reject cashier access');await forbidden.text();
    }
    const adminLogin=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:adminEmail,password,shopId:'shop-main'})});
    assert.equal(adminLogin.status,200,'Administrator login failed');
    const adminSession=await adminLogin.json();assert.equal(adminSession.user.scopedShopId,'shop-main');
    const adminHeaders={...withToken(adminSession.token),'X-Shop-Id':'shop-main'};
    // Durable editable draft API: real authenticated PostgreSQL operations,
    // no sale, counter allocation, inventory movement or ledger posting.
    const draftEndpoint=origin+'/api/invoice-draft';
    const cashierHeaders={...withToken(firstJson.token),'X-Shop-Id':'shop-main'};
    const readDraft=async(headers)=>{const r=await fetch(draftEndpoint,{headers});assert.equal(r.status,200);assert.match(r.headers.get('cache-control')||'',/no-store/);return r.json();};
    const draftWrite=(method,headers,body)=>fetch(draftEndpoint,{method,headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const editable={schema:1,lines:[{productId:'ci-draft-item-'+suffix,quantity:2,discount:0,sellingUnitId:'box',customUnitPrice:25}],discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account'};
    const businessEvidence=async()=> (await pool.query("SELECT (SELECT count(*) FROM sales_transactions)::text AS sales,(SELECT count(*) FROM stock_logs)::text AS stock,(SELECT coalesce(sum(last_number),0) FROM ars_invoice_counter)::text AS counter")).rows[0];
    const businessBefore=await businessEvidence();
    assert.equal((await fetch(draftEndpoint)).status,401);
    assert.equal((await fetch(draftEndpoint,{headers:withToken(firstJson.token)})).status,403);
    assert.equal((await fetch(draftEndpoint,{headers:{...cashierHeaders,'X-Shop-Id':'unauthorized-'+suffix}})).status,403);
    assert.equal(await readDraft(cashierHeaders),null);
    assert.equal(await readDraft(adminHeaders),null);
    assert.equal((await draftWrite('PUT',cashierHeaders,{draft:{...editable,pending:true},expectedRevision:null})).status,400);
    assert.equal((await draftWrite('PUT',cashierHeaders,{draft:editable,expectedRevision:null,ownerId:'forged'})).status,400);
    const saved=await draftWrite('PUT',cashierHeaders,{draft:editable,expectedRevision:null});assert.equal(saved.status,200);
    const v1=await saved.json();assert.equal(v1.state,'saved');assert.deepEqual(v1.draft,editable);
    assert.equal((await readDraft(cashierHeaders)).revision,v1.revision);
    assert.equal(await readDraft(adminHeaders),null,'Other account cannot read cashier draft');
    assert.equal((await draftWrite('DELETE',adminHeaders,{expectedRevision:v1.revision})).status,409);
    assert.equal((await draftWrite('PUT',cashierHeaders,{draft:editable,expectedRevision:null})).status,409);
    const revised={...editable,discountInput:'5'};
    const update=await draftWrite('PUT',cashierHeaders,{draft:revised,expectedRevision:v1.revision});assert.equal(update.status,200);
    const v2=await update.json();assert.notEqual(v2.revision,v1.revision);assert.deepEqual(v2.draft,revised);
    assert.equal((await draftWrite('DELETE',cashierHeaders,{expectedRevision:v1.revision})).status,409);
    assert.equal((await readDraft(cashierHeaders)).revision,v2.revision);
    assert.equal((await draftWrite('DELETE',cashierHeaders,{expectedRevision:v2.revision})).status,200);
    assert.equal(await readDraft(cashierHeaders),null);
    assert.deepEqual(await businessEvidence(),businessBefore);

    for(const path of ['accounting-overview','salary-payable/reconciliation','advances/reconciliation','statutory-settlements/controls','monthly-report?period=1901-01','reconciliation?period=1901-01']){
      const response=await fetch(origin+'/api/ars/payroll/'+path,{headers:adminHeaders});
      assert.equal(response.status,200,path+' administrator read failed');
      assert.match(response.headers.get('cache-control')||'',/no-store/);
      const data=await response.json();assert.equal(data.postingEnabled,false,path+' must not enable posting');
      const denied=await fetch(origin+'/api/ars/payroll/'+path,{headers:{...adminHeaders,'X-Shop-Id':'ci-unauthorized-shop-'+suffix}});
      assert.equal(denied.status,403,path+' must reject unauthorized shop header');await denied.text();
    }
    const postingOptions=await fetch(origin+'/api/ars/payroll/posting-options',{headers:adminHeaders});
    assert.equal(postingOptions.status,200);assert.equal((await postingOptions.json()).enabled,false);
    assert.equal((await fetch(origin+'/api/ars/payroll/posting-options',{headers:{...adminHeaders,'X-Shop-Id':'denied-'+suffix}})).status,403);
    for(const path of ['salary-payments','statutory-settlements','advances/ci-missing/disburse','advances/ci-missing/repay','proposals/ci-missing/post']){
      const response=await fetch(origin+'/api/ars/payroll/'+path,{method:'POST',headers:adminHeaders});
      assert.equal(response.status,409,path+' unconfirmed posting must be rejected');await response.text();
    }
    // Exercise the real authenticated GRN route using committed, isolated CI fixtures.
    const poId='ci-grn-po-'+suffix,batchId='ci-grn-'+suffix,otherPo='ci-other-po-'+suffix,otherBatch='ci-other-grn-'+suffix;
    const grnPath=(po,batch)=>origin+'/api/ars/purchases/'+encodeURIComponent(po)+'/receipts/'+encodeURIComponent(batch)+'/document';
    const endpoint=grnPath(poId,batchId);
    assert.equal((await fetch(endpoint)).status,401);
    assert.equal((await fetch(endpoint,{headers:{...withToken(firstJson.token),'X-Shop-Id':'shop-main'}})).status,403);
    assert.equal((await fetch(endpoint,{headers:adminHeaders})).status,404);
    // Existing purchase and receipt tables are initialized by the running server.
    const supplier='ci-grn-supplier-'+suffix,product='ci-grn-product-'+suffix;
    await pool.query("INSERT INTO suppliers(id,shop_id,name,company_name,phone) VALUES($1,'shop-main','CI GRN Supplier','CI GRN Supplier','')",[supplier]);
    await pool.query("INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description,variants_json) VALUES($1,'shop-main','CI GRN Lock',$2,'CI','Parts',10,20,0,1,'None','CI','[]'::jsonb)",[product,product]);
    await pool.query("INSERT INTO purchase_orders(id,shop_id,po_number,date,supplier_id,supplier_name,total,status) VALUES($1,'shop-main',$2,NOW(),$3,'CI GRN Supplier',100,'Partially Received')",[poId,poId,supplier]);
    const line=await pool.query("INSERT INTO purchase_order_items(purchase_order_id,product_id,product_name,quantity,cost_price,selling_unit_label,base_units_per_purchase_unit) VALUES($1,$2,'CI GRN Lock',10,10,'Box',5) RETURNING id",[poId,product]);
    await pool.query("INSERT INTO ars_receipt_batches(id,shop_id,purchase_order_id,request_key,received_by,note) VALUES($1,'shop-main',$2,$1,'CI Receiver','First batch'),($3,'shop-main',$2,$3,'CI Receiver','Second batch')",[batchId,poId,batchId+'-second']);
    await pool.query("INSERT INTO ars_receipt_batch_items(batch_id,purchase_order_item_id,quantity) VALUES($1,$2,2),($3,$2,3)",[batchId,line.rows[0].id,batchId+'-second']);
    const beforeStock=await pool.query('SELECT quantity FROM products WHERE id=$1',[product]);
    for(let repeat=0;repeat<2;repeat++){
      const result=await fetch(endpoint,{headers:adminHeaders});assert.equal(result.status,200,'GRN read failed');
      assert.match(result.headers.get('cache-control')||'',/no-store/);
      const grn=await result.json();
      assert.equal(grn.id,batchId);assert.equal(grn.shopId,'shop-main');assert.equal(grn.recorded_count,1);
      assert.deepEqual(grn.items,[{productName:'CI GRN Lock',unit:'Box',quantity:2,baseUnitsPerUnit:5}]);
      assert.equal(grn.note,'First batch');assert.ok(!('request_key' in grn));
    }
    assert.equal((await fetch(grnPath(poId,batchId+'-missing'),{headers:adminHeaders})).status,404);
    assert.equal((await fetch(grnPath(otherPo,batchId),{headers:adminHeaders})).status,404);
    assert.equal((await fetch(endpoint,{headers:{...adminHeaders,'X-Shop-Id':'ci-unauthorized-shop-'+suffix}})).status,403);
    assert.deepEqual((await pool.query('SELECT quantity FROM products WHERE id=$1',[product])).rows,beforeStock.rows);
    assert.equal(Number((await pool.query('SELECT COUNT(*) AS n FROM ars_receipt_batches WHERE purchase_order_id=$1',[poId])).rows[0].n),2);
    // Register a second real shop using an unrestricted administrator session.
    const globalLogin=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:adminEmail,password})});
    assert.equal(globalLogin.status,200);
    const globalSession=await globalLogin.json();
    assert.ok(!globalSession.user.scopedShopId);
    const globalHeaders={...withToken(globalSession.token),'Content-Type':'application/json'};
    const settingsResponse=await fetch(origin+'/api/settings',{headers:globalHeaders});
    assert.equal(settingsResponse.status,200);
    const settings=await settingsResponse.json();
    const secondShop='ci-second-shop-'+suffix;
    const secondLogo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const secondProfile={id:secondShop,name:'CI Second Shop',taxRate:0,invoicePrefix:'CI-SECOND',address:'',phone:'',logoUrl:secondLogo,printFormat:'a4'};
    const profiles=[...settings.shopProfiles,secondProfile];
    const saveSettings=(headers,payload)=>fetch(origin+'/api/settings',{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(payload)});
    assert.equal((await saveSettings(adminHeaders,{shopProfiles:profiles})).status,403,'Scoped admin cannot create a shop');
    const registered=await saveSettings(globalHeaders,{shopProfiles:profiles});
    assert.equal(registered.status,200,await registered.clone().text());
    const otherLogin=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:adminEmail,password,shopId:secondShop})});
    assert.equal(otherLogin.status,200);
    const otherSession=await otherLogin.json();assert.equal(otherSession.user.scopedShopId,secondShop);
    const otherHeaders={...withToken(otherSession.token),'X-Shop-Id':secondShop};
    for(const path of ['/api/settings','/api/db']){
      const response=await fetch(origin+path,{headers:otherHeaders});
      assert.equal(response.status,200);
      assert.match(response.headers.get('cache-control'),/no-store/);
      const data=await response.json();
      const visible=path==='/api/db'?data.settings:data;
      assert.deepEqual(visible.shopProfiles.map(p=>p.id),[secondShop]);
      assert.equal(visible.storeName,'CI Second Shop');
      assert.equal(visible.logoUrl,secondLogo);
      assert.equal(visible.shopProfiles[0].logoUrl,secondLogo);
    }
    for(const path of ['/api/backup/local-status','/api/backup/local-history']){
      assert.equal((await fetch(origin+path,{headers:otherHeaders})).status,403);
    }
    assert.equal((await fetch(origin+'/api/backup/local-status',{headers:globalHeaders})).status,200);
    assert.equal((await fetch(endpoint,{headers:otherHeaders})).status,404,'Registered second shop cannot read first shop GRN');
    assert.equal((await fetch(endpoint,{headers:{...otherHeaders,'X-Shop-Id':'shop-main'}})).status,403);
    assert.equal((await fetch(endpoint,{headers:{...adminHeaders,'X-Shop-Id':secondShop}})).status,403);
    const currentSettings=await (await fetch(origin+'/api/settings',{headers:globalHeaders})).json();
    const tampered=currentSettings.shopProfiles.map(p=>p.id===secondShop?{...p,name:'Unauthorized rename'}:p);
    assert.equal((await saveSettings(adminHeaders,{shopProfiles:tampered})).status,403);
    assert.equal((await saveSettings(adminHeaders,{shopProfiles:currentSettings.shopProfiles,storeName:'Unauthorized global rename'})).status,403);
    const ownUpdate=currentSettings.shopProfiles.map(p=>p.id==='shop-main'?{...p,phone:'0700000001'}:p);
    assert.equal((await saveSettings(adminHeaders,{shopProfiles:ownUpdate})).status,200);
    const filteredSave=await saveSettings(adminHeaders,{shopProfiles:ownUpdate.filter(p=>p.id==='shop-main')});
    assert.equal(filteredSave.status,200);
    assert.deepEqual((await filteredSave.json()).shopProfiles.map(p=>p.id),['shop-main']);
    const afterSave=await (await fetch(origin+'/api/settings',{headers:globalHeaders})).json();
    assert.deepEqual(afterSave.shopProfiles.find(p=>p.id===secondShop),currentSettings.shopProfiles.find(p=>p.id===secondShop));
    const mainProfile=await (await fetch(origin+'/api/settings',{headers:adminHeaders})).json();
    assert.notEqual(mainProfile.logoUrl,secondLogo);
    assert.equal(afterSave.shopProfiles.find(p=>p.id===secondShop).logoUrl,secondLogo);
    const adminLogout=await fetch(origin+'/api/auth/logout',{method:'POST',headers:adminHeaders});assert.equal(adminLogout.status,200);
    const revoked=await fetch(origin+'/api/ars/payroll/accounting-overview',{headers:adminHeaders});assert.equal(revoked.status,401);await revoked.text();
    const logout = await fetch(origin + '/api/auth/logout', {
      method: 'POST', headers: withToken(firstJson.token),
    });
    assert.equal(logout.status, 200);
    const signedOut = await fetch(origin + '/api/profile', { headers: withToken(firstJson.token) });
    assert.equal(signedOut.status, 401, 'Signed-out token must be revoked');

    const second = await login(password);
    assert.equal(second.status, 200, output.slice(-3000));
    const secondJson = await second.json();
    const rotate = await fetch(origin + '/api/profile', {
      method: 'PUT', headers: { ...withToken(secondJson.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: password, newPassword: updatedPassword }),
    });
    assert.equal(rotate.status, 200, output.slice(-3000));
    const rotated = await rotate.json();
    assert.ok(rotated.token);
    const stale = await fetch(origin + '/api/profile', { headers: withToken(secondJson.token) });
    assert.equal(stale.status, 401, 'Password rotation must invalidate old token');
    const fresh = await fetch(origin + '/api/profile', { headers: withToken(rotated.token) });
    assert.equal(fresh.status, 200);
    const wrongPassword = await login(password);
    assert.equal(wrongPassword.status, 401);
    const newPasswordLogin = await login(updatedPassword);
    assert.equal(newPasswordLogin.status, 200);
  } finally {
    if (child && child.exitCode == null) {
      child.kill('SIGTERM');
      for (let n = 0; n < 30 && child.exitCode == null; n++) await pause(100);
      if (child.exitCode == null) child.kill('SIGKILL');
    }
    await pool.end();
  }
});
