// Real local queue, retained evidence, PDF renderer and Worker with SQLite.
// No POS deployment, credentials, remote D1, Google account or provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import pg from 'pg';
import {execFileSync} from 'node:child_process';
import {approveInvoiceDevice} from '../cloud/production/operator.mjs';
import {firstMigration} from '../cloud/production/prepare.mjs';
import {dispatchInvoice} from '../cloud/production/invoices.mjs';
import {createManagedMailClient} from '../scripts/managed-mail-client.mjs';
import {createManagedRegistration} from '../scripts/managed-registration.mjs';
import {invoiceSetupStep,openProductionInvoices} from '../backend/services/productionInvoiceEnrollment.mjs';
import {runManagedCustomerVerification} from '../backend/services/managedCustomerVerification.mjs';
import {initCustomerEmailDelivery} from '../backend/services/customerEmailDelivery.mjs';
import {queueTestInvoiceAtSale} from '../backend/services/testCustomerInvoice.mjs';
import {invoiceDeliveryStatus} from '../backend/services/invoiceDeliveryStatus.mjs';
import {runCustomerEmailWorker,recoverInterruptedCustomerDelivery,productionInvoiceWorkDue} from '../backend/services/customerEmailWorker.mjs';

import {desktopInvoiceProfile} from '../backend/services/desktopInvoiceProfile.mjs';
import {queueProductionInvoiceAtSale,productionInvoiceCycle} from '../backend/services/productionInvoice.mjs';

async function service(t){
 const role='customer-invoices',origin='https://ars-customer-invoices-production.fixture.workers.dev',id=randomUUID(),bootstrapId=randomUUID();
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 sql.exec(firstMigration(role,origin,id,'fixture'));
 const dir=new URL('../cloud/mail-relay/migrations/',import.meta.url);
 for(const n of (await readdir(dir)).filter(n=>n.endsWith('.sql')).sort())sql.exec(await readFile(new URL(n,dir),'utf8'));
 const DB={prepare:q=>({bind:(...args)=>({first:async()=>sql.prepare(q).get(...args)})})};
 const owner={userId:'owner',role:'Super Admin',userCreatedAt:new Date().toISOString(),email:'owner@example.com'};
 const env={DB,SERVICE_ROLE:role,SERVICE_ID:id,PUBLIC_ORIGIN:origin,WORKERS_SUBDOMAIN:'fixture',PRODUCTION_ENABLED:'true',
  MAIL_RATE_LIMIT:{limit:async()=>({success:true})},MAIL_RELAY_MODE:'production-invoices',
  APPROVED_SETUP_ID:bootstrapId,APPROVED_OWNER_EMAIL:owner.email,MAIL_OWNER_SIGNUP_ENABLED:'true',
  MAIL_INVOICE_REVIEW_ENABLED:'true',MAIL_CUSTOMER_VERIFICATION_ENABLED:'true',MAIL_INVOICE_MAILBOX_ENABLED:'true',
  MAIL_CUSTOMER_FINANCIAL_ENABLED:'true',MAIL_GLOBAL_DAILY_LIMIT:'20',BREVO_API_KEY:'fixture',
  MAIL_SYSTEM_SENDER:'system@example.com',MAIL_BUSINESS_SENDER:'business@example.com',
  MAIL_VERIFICATION_SECRET:randomBytes(32).toString('base64url'),MAIL_CUSTOMER_VERIFICATION_SECRET:randomBytes(32).toString('base64url')};
 const sends=[],records=new Map(),state={lost:false};
 const store={async read(k){if(!records.has(k))throw Error('Missing');return records.get(k);},
  async write(k,v){if(records.has(k))assert.deepEqual(records.get(k),v);records.set(k,structuredClone(v));},
  async listMailRenewalIds(){return [];},async listMailNext(){return [...records.values()].filter(v=>v.kind==='mailnext');}};
 const fetcher=async(url,options)=>{
  if(state.offline)throw Error('Fixture disconnected before relay inspection');
  return dispatchInvoice(new Request(url,{...options,headers:{...options.headers,'cf-connecting-ip':'192.0.2.4'}}),env,async(_,o)=>{
  sends.push(JSON.parse(o.body));
  if(state.lost)throw Error('Simulated provider timeout');
  return {status:201,json:async()=>({messageId:'fixture'})};
 });
 };
 const client=createManagedMailClient({origin,store,fetcher});
 const registration=createManagedRegistration({origin,bootstrapId,client,store,stillCurrent:async()=>true});
 const database={database:'hardware_pos_ars',system_identifier:'11',database_oid:'22'};
 const args={owner,database,signup:true,consent:true};
 const code=()=>sends.at(-1).textContent.match(/Verification code: (\d{6})/)[1];
 return {sql,env,origin,fetcher,sends,client,store,bootstrapId,registration,args,code,state};
}

test('invoice service refuses inactive, misdirected, unapproved and out-of-scope requests',async t=>{
 const f=await service(t);
 const request=(route='/v1/owner-signup/request',origin=f.origin)=>f.fetcher(origin+route,{method:'POST',
  headers:{'content-type':'application/json',authorization:'Bearer '+randomBytes(32).toString('base64url')},
  body:JSON.stringify({installationId:f.bootstrapId,email:f.args.owner.email})});
 assert.equal((await request()).status,503);
 f.sql.exec('UPDATE ars_production_binding SET enabled=1');
 assert.equal((await request(undefined,'https://wrong.invalid')).status,503);
 for(const path of ['/v1/notifications/invoice','/v1/customer-notifications/customer-payment-receipt','/v1/recovery/deliver','/v1/verification/confirm'])
  assert.equal((await request(path)).status,503);
 for(const [key,value] of Object.entries({SERVICE_ID:randomUUID(),SERVICE_ROLE:'account-recovery',PRODUCTION_ENABLED:'false',
  MAIL_TRUSTED_INVOICE_OWNER:f.args.owner.email,MAIL_RELAY_MODE:'staging',APPROVED_SETUP_ID:randomUUID(),APPROVED_OWNER_EMAIL:'someone@example.com'})){
  const old=f.env[key];f.env[key]=value;
  assert.ok((await request()).status>=400,key);
  f.env[key]=old;
 }
 assert.equal(f.sends.length,0);
});

async function local(t){
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');
 assert.equal(url.pathname,'/hardware_pos_ci');
 assert.equal(url.search,'');
 // These temp tables belong to one session. Keep it until t.after even if Chrome takes over ten seconds.
 const db=new pg.Pool({connectionString:url.href,max:1,idleTimeoutMillis:0,options:'-c search_path=pg_temp'});
 t.after(()=>db.end());
 await db.query(`SET search_path=pg_temp;
 CREATE TEMP TABLE users(id text,created_at timestamptz,email text,role text,password_hash text);
 CREATE TEMP TABLE ars_business_email_owner(id text,user_id text,user_created_at timestamptz,email text,revision uuid,enabled boolean,verified_at timestamptz,transport text);
 CREATE TEMP TABLE customers(id text,shop_id text,email text,created_at timestamptz);
 CREATE TEMP TABLE ars_customer_email_preferences(shop_id text,customer_id text,customer_created_at timestamptz,email text,revision uuid,kinds jsonb,enabled boolean,evidence text);
 CREATE TEMP TABLE sales_transactions(id text,shop_id text,customer_id text,status text,date timestamptz,invoice_number text,customer_name text,subtotal numeric,tax numeric,discount_amount numeric,total numeric,payment_method text,wholesale_meta jsonb);
 CREATE TEMP TABLE sales_transaction_items(id text,transaction_id text,product_name text,quantity int,selling_price numeric,discount numeric,discount_amount numeric);
 CREATE TEMP TABLE ars_gl_journals(id text,shop_id text,source_id text,source_kind text);
 CREATE TEMP TABLE ars_gl_sales_returns(shop_id text,invoice_id text);
 CREATE TEMP TABLE ars_invoice_due_dates(shop_id text,invoice_id text,due_date date);
 INSERT INTO customers VALUES ('buyer','shop','buyer@example.com',now()-interval '1 day');`);
 await initCustomerEmailDelivery(db);
 await db.query(`CREATE TEMP TABLE ars_customer_email_reminders (LIKE ars_customer_email_outbox,day date);
 CREATE TEMP TABLE ars_customer_email_statements (LIKE ars_customer_email_outbox,month date);`);
 return db;
}

for(const scenario of ['accepted','uncertain','withdrawn','offline','offline-withdrawn','offline-address-change','offline-verification-removed','offline-new-consent','offline-replaced-customer',...(process.env.ARS_DESKTOP_UI_CI==='1'?['desktop']:[])])test('posted sale with invoice consent, outcome '+scenario,async t=>{
 const lost=scenario==='uncertain';
 const f=await service(t),db=await local(t);
 f.sql.exec('UPDATE ars_production_binding SET enabled=1');
 const root=await mkdtemp(join(tmpdir(),'ars-isolated-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const config={ARS_PRODUCTION_INVOICES_ENABLED:'true',ARS_LISTEN_HOST:'127.0.0.1',
  ARS_INVOICE_SETUP_ID:f.bootstrapId,ARS_INVOICE_OWNER_REVISION:randomUUID(),ARS_INVOICE_ACTIVATED_AT:String(Date.now()-20000)};
 if(scenario==='offline')config.ARS_INVOICE_OWNER_TRANSPORT='smtp';
 const profile=desktopInvoiceProfile({arsWindowsInvoiceProtocol:'production-invoices-v1',arsProductionWorkersSubdomain:'fixture'},config);
 assert.equal(profile.origin,f.origin);
 const scope={...profile.scope};
 await db.query("INSERT INTO users VALUES($1,$2,$3,'Super Admin','fixture')",[f.args.owner.userId,f.args.owner.userCreatedAt,f.args.owner.email]);
 await db.query("INSERT INTO ars_business_email_owner SELECT 'owner',id,created_at,email,$1,true,now(),$2 FROM users",[scope.originalOwnerRevision,scope.ownerTransport]);
 const options={root,profile,owner:{...f.args.owner,revision:scope.originalOwnerRevision,enabled:true,verified:true},
  database:f.args.database,store:f.store,client:f.client,confirmation:'ENROLL INVOICES '+f.bootstrapId,stillCurrent:async()=>true};
 const step=(action,extra={})=>invoiceSetupStep(options,{setupId:f.bootstrapId,action,consent:true,...extra});
 await assert.rejects(step('request',{consent:false}));
 await assert.rejects(step('request',{setupId:randomUUID()}));
 assert.deepEqual(await step('status'),{state:'unconfirmed'});
 assert.equal(f.sends.length,0);
 if(scenario==='desktop'){
  const {invoiceDesktop}=await import('./ui/desktop-services.mjs');
  await invoiceDesktop(options,f.code,()=>{
   const review=f.sql.prepare('SELECT device_id,requested_at FROM mail_invoice_review').get();
   const row=f.sql.prepare(approveInvoiceDevice).get('desktop-approval',f.bootstrapId,review.device_id,
    review.requested_at,f.args.owner.email,f.origin,f.env.SERVICE_ID);
   assert.equal(row.device_id,review.device_id);
  });
 }else{
  const start=await step('request');
  assert.equal(start.state,'code');
  assert.deepEqual(await step('confirm',{challengeId:start.challengeId,code:f.code()}),{state:'verified'});
  assert.deepEqual(await step('review'),{state:'pending'});
  const review=f.sql.prepare('SELECT device_id,requested_at FROM mail_invoice_review').get();
  const approve=email=>f.sql.prepare(approveInvoiceDevice).get('review-123',f.bootstrapId,review.device_id,
   review.requested_at,email,f.origin,f.env.SERVICE_ID);
  await assert.rejects(step('enable',{confirmation:options.confirmation}));
  assert.equal(approve('wrong@example.com'),undefined);
  assert.equal(approve(f.args.owner.email).device_id,review.device_id);
  assert.equal(approve(f.args.owner.email),undefined);
  assert.deepEqual(await step('check'),{state:'approved'});
  assert.equal(await openProductionInvoices(options),null);
  await assert.rejects(step('enable',{confirmation:'ENROLL INVOICES '+randomUUID()}));
  assert.deepEqual(await step('enable',{confirmation:options.confirmation}),{state:'active'});
  assert.deepEqual(await step('status'),{state:'active'});
 }
 const {guard,binding}=await openProductionInvoices(options);
 assert.equal(profile.matches(binding,guard),true);
 const shop={id:'shop',name:'Sample Shop'},revision=randomUUID(),allowed=()=>true;
 const verify=(operation,fields={})=>runManagedCustomerVerification({db,guard,allowed,client:f.client,binding,
  invoiceOnly:true,shopId:shop.id,customerId:'buyer',revision,operation,...fields});
 assert.equal((await verify('request')).state,'held-for-review');
 await db.query(`INSERT INTO ars_customer_email_preferences SELECT shop_id,id,created_at,email,$1,'["invoice"]',true,'Fixture consent' FROM customers`,[revision]);
 f.env.MAIL_CUSTOMER_FINANCIAL_ENABLED='false';
 assert.notEqual((await verify('request')).state,'accepted');
 assert.equal(f.sends.length,1);
 f.env.MAIL_CUSTOMER_FINANCIAL_ENABLED='true';
 const challenge=await verify('request');
 assert.equal(challenge.state,'accepted');
 assert.equal((await verify('confirm',{challengeId:challenge.challengeId,code:f.code()})).state,'verified');
 assert.equal(f.sends.length,2);
 const sale={id:'i',shopId:shop.id,customerId:'buyer'};
 const c=await db.connect();
 try{
  // A fully eligible historical TEST row may never enter the production run.
  await c.query('BEGIN');
  await c.query("INSERT INTO sales_transactions VALUES('old','shop','buyer','Completed',now(),'OLD','Sample',100,0,0,100,'Cash','{}')");
  assert.equal(await queueTestInvoiceAtSale(c,{...sale,id:'old'}),true);
  await c.query("INSERT INTO sales_transactions SELECT 'older',shop_id,customer_id,status,date,'OLDER',customer_name,subtotal,tax,discount_amount,total,payment_method,wholesale_meta FROM sales_transactions WHERE id='old'");
  await c.query('COMMIT');
  await c.query('BEGIN');
  assert.equal(await queueProductionInvoiceAtSale(c,{...sale,id:'older'},scope),false);
  await c.query(`INSERT INTO sales_transactions VALUES('i','shop','buyer','Completed',now(),'INV-01','Sample',100,0,0,100,'Cash','{"lineMathVersion":1}');
    INSERT INTO sales_transaction_items VALUES('line','i','Hammer',1,100,0,0);`);
  for(const patch of [{enabled:false},{testDeliveryDisabled:false},{setupId:scope.originalOwnerRevision},{activatedAt:Date.now()+60000}]){
   assert.equal(await queueProductionInvoiceAtSale(c,sale,{...scope,...patch}),false);
  }
  await c.query('SAVEPOINT changed_owner');
  await c.query('UPDATE ars_business_email_owner SET enabled=false');
  assert.equal(await queueProductionInvoiceAtSale(c,sale,scope),false);
  await c.query('ROLLBACK TO SAVEPOINT changed_owner');
  assert.equal(await queueProductionInvoiceAtSale(c,sale,{...scope,originalOwnerRevision:randomUUID()}),false);
  await c.query('DROP TABLE pg_temp.ars_business_email_owner');
  assert.equal(await queueProductionInvoiceAtSale(c,sale,scope),false);
  assert.equal((await c.query("SELECT 1 FROM sales_transactions WHERE id='i'")).rowCount,1);
  await c.query('ROLLBACK TO SAVEPOINT changed_owner');
  await c.query("SAVEPOINT stale_consent");
  await c.query("UPDATE ars_customer_email_verification SET verified_at=now()-interval '1 day'");
  assert.equal(await queueProductionInvoiceAtSale(c,sale,scope),false);
  await c.query("ROLLBACK TO SAVEPOINT stale_consent");
  assert.equal(await queueProductionInvoiceAtSale(c,sale,scope),true);
  assert.equal(await queueProductionInvoiceAtSale(c,sale,scope),false);
  await c.query('COMMIT');
 }finally{c.release();}
 const receipt=()=>invoiceDeliveryStatus(db,shop.id,sale.id,scope.setupId);
 assert.equal(await receipt(),'queued');
 assert.equal(await productionInvoiceWorkDue(db,scope.setupId),true);
 assert.equal(await productionInvoiceWorkDue(db,randomUUID()),false);
 const context={guard,client:f.client,binding,ownerRevision:scope.originalOwnerRevision,
  identity:f.bootstrapId,current:async()=>true};
 const startWorker=()=>productionInvoiceCycle({db,scope,allowed:profile.allowed,shops:async()=>[shop],logo:()=>null,openContext:async()=>context});
 let run=startWorker();
 config.ARS_MANAGED_MAIL_STAGING='true';
 assert.equal(await run(),'paused');
 delete config.ARS_MANAGED_MAIL_STAGING;
 context.guard={...guard,installationRevision:randomUUID()};
 assert.equal(await run(),'paused');
 context.guard=guard;
 scope.testDeliveryDisabled=false;
 assert.equal(await run(),'paused');
 scope.testDeliveryDisabled=true;
 const fail=()=>assert.fail('No other installation can prepare this invoice');
 const worker={db,shop,invoiceOnly:true,guard,allowed,prepare:fail,inspect:fail,submit:fail};
 assert.equal(await runCustomerEmailWorker({...worker,productionSetupId:randomUUID()}),'idle');
 const selected=[];
 assert.equal(await runCustomerEmailWorker({...worker,prepare:async j=>{selected.push(j.sourceId);return null;}}),'retry');
 assert.deepEqual(selected,['old']);
 assert.equal(await runCustomerEmailWorker(worker),'idle');
 await db.query('DELETE FROM ars_customer_email_preflight');
 assert.equal(await run(),'retry','no journal must block dispatch');
 assert.equal(f.sends.length,2);
 await db.query("INSERT INTO ars_gl_journals VALUES('journal','shop','i','Sale'); DELETE FROM ars_customer_email_preflight");
 if(scenario==='withdrawn'){
  const {customerConsentKey}=await import('../cloud/mail-relay/customer-revocation.mjs');
  const consentKey=await customerConsentKey({shopId:shop.id,customerId:sale.customerId,preferenceRevision:revision});
  const result=await f.client.revokeCustomerConsent({credentialId:binding.credentialId,expectedOwnerId:binding.ownerId,
   expectedInstallationId:binding.installationId,expectedEmail:binding.email,stillCurrent:async()=>true,consentKey});
  assert.equal(result.state,'revoked');
  assert.equal(await run(),'retry');
  assert.equal(f.sends.length,2);
  return;
 }
 if(scenario.startsWith('offline')){
  f.state.offline=true;
  for(let n=1;n<=3;n++){
   assert.equal(await run(),'retry');
   assert.equal(f.sends.length,2);
   assert.equal((await db.query("SELECT 1 FROM ars_customer_email_attempts WHERE job_id LIKE 'production:%'")).rowCount,0);
   const delay=await db.query("SELECT failures,next_attempt_at>now() AS waiting FROM ars_customer_email_preflight WHERE job_id LIKE 'production:%'");
   assert.equal(Number(delay.rows[0].failures),n);
   assert.equal(delay.rows[0].waiting,true);
   assert.equal(await receipt(),'deferred');
   assert.equal(await productionInvoiceWorkDue(db,scope.setupId),false);
   run=startWorker();
   assert.equal(await run(),'idle','respect persisted retry delay after restarting the worker');
   await db.query("UPDATE ars_customer_email_preflight SET next_attempt_at=now()-interval '1 second' WHERE job_id LIKE 'production:%'");
  }
  if(scenario==='offline-withdrawn')await db.query("UPDATE ars_customer_email_preferences SET enabled=false WHERE customer_id='buyer'");
  if(scenario==='offline-address-change')await db.query("UPDATE customers SET email='changed@example.invalid' WHERE id='buyer'");
  // The same address alone cannot carry authorization across a restart.
  if(scenario==='offline-verification-removed')await db.query("DELETE FROM ars_customer_email_verification WHERE customer_id='buyer'");
  if(scenario==='offline-new-consent')await db.query("UPDATE ars_customer_email_preferences SET revision=$1 WHERE customer_id='buyer'",[randomUUID()]);
  if(scenario==='offline-replaced-customer')await db.query("UPDATE customers SET created_at=created_at+interval '1 second' WHERE id='buyer'");
  f.state.offline=false;
  if(scenario!=='offline'){
   assert.equal(await run(),'idle');
   assert.equal(await startWorker()(),'idle');
   assert.equal(f.sends.length,2);
   assert.equal((await db.query("SELECT 1 FROM ars_customer_email_attempts WHERE job_id LIKE 'production:%'")).rowCount,0);
   return;
  }
 }
 f.state.lost=lost;
 const attempt=run();
 assert.equal(await run(),'paused','concurrent tick must not submit again');
 assert.equal(await attempt,lost?'uncertain':'accepted');
 assert.equal(await receipt(),lost?'review':'accepted');
 assert.equal(await productionInvoiceWorkDue(db,scope.setupId),false);
 assert.equal(await run(),'idle');
 const restarted=startWorker();
 assert.equal(await restarted(),'idle','restart must not replay either accepted or uncertain submissions');
 assert.equal(f.sends.length,3);
 const message=f.sends.at(-1);
 assert.deepEqual(message.to,[{email:'buyer@example.com'}]);
 assert.equal(message.sender.email,'business@example.com');
 assert.equal(message.attachment.length,1);
 assert.match(message.attachment[0].name,/INV-01.*\.pdf$/);
 const pdf=Buffer.from(message.attachment[0].content,'base64');
 assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
 if(process.env.ARS_VERIFY_ATTACHMENT_CI==='1'){
  // Decode the final simulated provider payload, not a separate rendering.
  const raw=execFileSync('pdftotext',['-raw','-','-'],{input:pdf,encoding:'utf8',timeout:10000});
  const content=raw.replace(/\s+/g,'');
  for(const field of ['INV-01','Customer:Sample','Hammer','Cash','DIGITALCOPY','SYSTEM-GENERATEDELECTRONICCOPY']){
   assert.ok(content.includes(field),'Missing invoice field '+field);
  }
  assert.match(content,/TotalRs\.100\.00/);
  assert.doesNotMatch(content,/OLDER|buyer@example|owner@example|CIManager|PRIVATEKEY/i);
  const info=execFileSync('pdfinfo',['-'],{input:pdf,encoding:'utf8',timeout:10000});
  assert.match(info,/Pages:\s+1\b/);
 }
 assert.equal(f.sql.prepare("SELECT state FROM mail_delivery_ledger WHERE kind='customer-invoice'").get().state,lost?'uncertain':'accepted');
});

test('interrupted submissions are isolated by installation and never requeued',async t=>{
 const db=await local(t),setup=randomUUID(),other=randomUUID();
 const job=id=>'production:'+id+':held';
 for(const id of ['legacy',job(setup),job(other)])
  await db.query("INSERT INTO ars_customer_email_attempts(job_id,shop_id,attempt_id,state) VALUES($1,'shop',$2,'submitting')",[id,randomUUID()]);
 const pending=async()=> (await db.query("SELECT job_id FROM ars_customer_email_attempts WHERE state='submitting' ORDER BY job_id")).rows.map(r=>r.job_id);
 await assert.rejects(recoverInterruptedCustomerDelivery(db,'shop','bad-id'));
 assert.equal(await recoverInterruptedCustomerDelivery(db,'shop',setup),1);
 assert.deepEqual(await pending(),['legacy',job(other)]);
 assert.equal(await recoverInterruptedCustomerDelivery(db,'shop',setup),0);
 assert.equal(await recoverInterruptedCustomerDelivery(db,'shop'),1);
 assert.deepEqual(await pending(),[job(other)]);
 assert.equal((await db.query("SELECT * FROM ars_customer_email_attempts WHERE state='uncertain' AND finished_at IS NOT NULL")).rowCount,2);
});

test('independent owner consent sends only new events and obeys device revocation',async t=>{
 const {notificationConsent}=await import('../backend/services/productionInvoiceEnrollment.mjs');
 const {enqueueBusinessOwnerEvent}=await import('../backend/services/businessEmailOutbox.mjs');
 const {createManagedOutboxAdapter}=await import('../backend/services/managedOutboxAdapter.mjs');
 const {runInvoiceEmailWorker}=await import('../backend/services/businessEmailWorker.mjs');
 const f=await service(t),db=await local(t),id=randomUUID(),revision=randomUUID();
 f.sql.exec('UPDATE ars_production_binding SET enabled=1');
 Object.assign(f.env,{APPROVED_NOTIFICATION_ID:id,MAIL_OWNER_NOTIFICATIONS_ENABLED:'true'});
 const root=await mkdtemp(join(tmpdir(),'ars-notifications-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const config={ARS_PRODUCTION_INVOICES_ENABLED:'true',ARS_LISTEN_HOST:'127.0.0.1',ARS_INVOICE_SETUP_ID:f.bootstrapId,
  ARS_INVOICE_OWNER_REVISION:revision,ARS_INVOICE_ACTIVATED_AT:String(Date.now()-20000),
  ARS_PRODUCTION_OWNER_NOTIFICATIONS_ENABLED:'true',ARS_OWNER_NOTIFICATION_ID:id};
 const profile=desktopInvoiceProfile({arsWindowsInvoiceProtocol:'production-invoices-v1',arsProductionWorkersSubdomain:'fixture'},config);
 const owner={...f.args.owner,revision,enabled:true,verified:true};
 const options={root,profile,owner,database:f.args.database,store:f.store,client:f.client,stillCurrent:async()=>true,
  clock:async()=>Number((await db.query('SELECT ceil(extract(epoch FROM clock_timestamp())*1000) AS ms')).rows[0].ms)};
 await db.query("INSERT INTO users VALUES($1,$2,$3,'Super Admin','fixture')",[owner.userId,owner.userCreatedAt,owner.email]);
 await db.query("INSERT INTO ars_business_email_owner SELECT 'owner',id,created_at,email,$1,true,now(),'managed' FROM users",[revision]);
 await db.query(`CREATE TEMP TABLE ars_business_email_outbox(id text primary key,invoice_id text,shop_id text,
  owner_revision uuid,recipient text,snapshot jsonb,state text default 'queued',attempt_id uuid,
  attempts int default 0,next_attempt_at timestamptz default now(),updated_at timestamptz default now(),created_at timestamptz default now(),accepted_at timestamptz)`);
 const enqueue=key=>enqueueBusinessOwnerEvent(db,{kind:'customer-payment',id:key,reference:'PAY-'+key,customerName:'Example',
  shopId:'shop',date:'2026-12-09',amount:1000,method:'Cash'},'ARS Distributors');
 await enqueue('old');
 const step=(action,extra={})=>invoiceSetupStep(options,{setupId:f.bootstrapId,action,consent:true,...extra});
 const start=await step('request');
 assert.equal((await step('confirm',{challengeId:start.challengeId,code:f.code()})).state,'verified');
 assert.equal((await step('review')).state,'pending');
 const review=f.sql.prepare('SELECT device_id,requested_at FROM mail_invoice_review').get();
 f.sql.prepare(approveInvoiceDevice).get('approval-123',f.bootstrapId,review.device_id,review.requested_at,owner.email,f.origin,f.env.SERVICE_ID);
 assert.equal((await step('enable',{confirmation:'ENROLL INVOICES '+f.bootstrapId})).state,'active');
 assert.equal((await step('status')).notifications,false);
 const confirmation='ENABLE NEW OWNER NOTIFICATIONS';
 await assert.rejects(step('notifications',{confirmation,consent:false}));
 assert.equal(await notificationConsent(options),null);
 const {binding}=await openProductionInvoices(options);
 assert.equal(await f.client.ownerChannel(binding,review.device_id,true),null);
 assert.equal((await step('notifications',{confirmation})).notifications,true);
 const consent=await notificationConsent(options);
 const channel=await f.client.ownerChannel(binding,id);
 const managed=createManagedOutboxAdapter({client:channel,binding:{...binding,credentialId:id,installationId:id}});
 const tick=()=>runInvoiceEmailWorker({db,allowed:()=>true,managed,reserveDelivery:job=>consent.guard.reserve(job),scope:consent.scope});
 assert.equal(await tick(),'idle');
 await enqueue('new');
 assert.equal(await tick(),'accepted');
 assert.equal(await tick(),'idle');
 assert.equal(f.sends.length,2);
 assert.equal(f.sends[1].to[0].email,owner.email);
 assert.equal((await db.query("SELECT state FROM ars_business_email_outbox WHERE invoice_id='customer-payment:old'")).rows[0].state,'queued');
 f.state.offline=true;
 assert.equal((await step('pause-notifications',{confirmation:'PAUSE OWNER NOTIFICATIONS'})).state,'paused');
 assert.equal(await notificationConsent(options),null);
 await enqueue('paused');
 f.state.offline=false;
 assert.equal((await step('notifications',{confirmation})).notifications,true);
 const resumed=await notificationConsent(options);
 assert.ok(resumed.scope.since>consent.scope.since);
 assert.equal(await runInvoiceEmailWorker({db,allowed:()=>true,managed,reserveDelivery:job=>resumed.guard.reserve(job),scope:resumed.scope}),'idle');
 f.sql.exec('UPDATE mail_invoice_review SET revoked=1');
 assert.equal(await f.client.ownerChannel(binding,id),null);
 assert.equal(f.sends.length,2);
});
