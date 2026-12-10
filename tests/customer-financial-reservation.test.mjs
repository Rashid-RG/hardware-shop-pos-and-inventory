import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {authorizeMailInstallation,hashInstallationCredential,reserveMailDelivery,settleMailDelivery} from '../cloud/mail-relay/delivery-ledger.mjs';
import {customerConsentKey,revokeCustomerConsent} from '../cloud/mail-relay/customer-revocation.mjs';
import {reserveCustomerFinancialDelivery} from '../cloud/mail-relay/customer-financial-reservation.mjs';
const token='A'.repeat(43),revision='12345678-1234-4123-8123-123456789abc',recipient='customer@example.com';
const binding={shopId:'shop',customerId:'customer',preferenceRevision:revision};
const kinds=['invoice','payment-receipt','registration','quotation','cheque-status','upcoming-reminder','due-reminder','overdue-reminder','monthly-statement','settled-account','invoice-cancellation','partial-return','fifo-receipt','refund-payment'].map(k=>'customer-'+k);
const day=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
const month=()=>new Date(Date.parse(day().slice(0,7)+'-01')-86400000).toISOString().slice(0,7);
const past=n=>new Date(Date.parse(day())-n*86400000).toISOString().slice(0,10);
const source=k=>k.endsWith('-reminder')?day():k==='customer-monthly-statement'?month():k==='customer-registration'?binding.customerId:'event-1';
async function fixture(t,limit=30){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../cloud/mail-relay/migrations/',import.meta.url);
 for(const name of readdirSync(dir).filter(n=>n.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(name,dir),'utf8'));
 const now=Math.floor(Date.now()/1000);
 sql.prepare('INSERT INTO mail_owners VALUES(?,?,?,?,?,?)').run('owner','owner@example.com',1,1,1,limit);
 sql.prepare('INSERT INTO mail_installations VALUES(?,?,?,?,?,?,?)').run('device','owner',1,await hashInstallationCredential(token),'notifications',now+3600,0);
 sql.prepare('INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled,challenge_installation_id,verified_at) VALUES(?,?,?,?,?,?,1,?,?)').run('owner',1,'shop','customer',revision,recipient,'device',now);
 const db={prepare(q){return {bind(...args){return {async first(){return sql.prepare(q).get(...args);}};}};}};
 const auth=await authorizeMailInstallation(db,token,'invoice');assert.ok(auth);
 const grant=kind=>sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner','shop','customer',1,revision,kind);
 const reserve=(kind,options={})=>reserveCustomerFinancialDelivery(db,options.auth??auth,options.binding??binding,kind,options.source??source(kind),options.recipient??recipient,options.limit??30,options.settlementDay??day());
 const count=()=>sql.prepare('SELECT count(*) AS n FROM mail_delivery_ledger').get().n;
 return {sql,db,auth,grant,reserve,count};
}
for(const kind of kinds)test('atomic hosted reservation: '+kind,async t=>{
 const f=await fixture(t);
 assert.equal(await f.reserve(kind),null);assert.equal(f.count(),0);
 f.grant(kind);
 assert.equal(await f.reserve(kind,{recipient:'other@example.com'}),null);
 const r=await f.reserve(kind);assert.ok(r);assert.equal(f.count(),1);
 assert.equal(await settleMailDelivery(f.db,r,'accepted'),true);
 assert.equal(await f.reserve(kind),null);assert.equal(f.count(),1);
});
test('atomic reservation rechecks stale installation, owner, mailbox, grant and revocation',async t=>{
 for(const mutation of ['UPDATE mail_installations SET revoked=1','UPDATE mail_installations SET expires_at=0','UPDATE mail_owners SET revision=2','UPDATE mail_owners SET enabled=0','UPDATE mail_owners SET verified=0','UPDATE mail_customer_approvals SET enabled=0','UPDATE mail_customer_approvals SET verified_at=NULL','UPDATE mail_customer_approvals SET email=\'other@example.com\'','UPDATE mail_customer_financial_grants SET enabled=0','UPDATE mail_customer_financial_grants SET owner_revision=2']){
  const f=await fixture(t);f.grant('customer-invoice');f.sql.exec(mutation);
  assert.equal(await f.reserve('customer-invoice'),null);assert.equal(f.count(),0);
 }
 const f=await fixture(t);f.grant('customer-invoice');const consentKey=await customerConsentKey(binding);
 for(let i=0;i<2;i++)assert.equal((await revokeCustomerConsent({db:f.db,token,body:{consentKey}})).state,'revoked');
 f.sql.exec('UPDATE mail_customer_approvals SET enabled=1; UPDATE mail_customer_financial_grants SET enabled=1');
 assert.equal(await f.reserve('customer-invoice'),null);assert.equal(f.count(),0);
});
test('owner and global quotas include owner notifications and uncertain reservations',async t=>{
 for(const [ownerLimit,globalLimit] of [[1,30],[30,1]]){
  const f=await fixture(t,ownerLimit);f.grant('customer-invoice');
  const r=await reserveMailDelivery(f.db,f.auth,'owner-event',globalLimit);assert.ok(r);
  assert.equal(await settleMailDelivery(f.db,r,'uncertain'),true);
  assert.equal(await f.reserve('customer-invoice',{limit:globalLimit}),null);assert.equal(f.count(),1);
 }
});
test('concurrent attempts reserve one event, and reminders share one daily identity',async t=>{
 const f=await fixture(t);f.grant('customer-invoice');
 const results=await Promise.all(Array.from({length:12},()=>f.reserve('customer-invoice')));
 assert.equal(results.filter(Boolean).length,1);assert.equal(f.count(),1);
 for(const k of ['customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder'])f.grant(k);
 assert.ok(await f.reserve('customer-due-reminder'));assert.equal(await f.reserve('customer-overdue-reminder'),null);assert.equal(await f.reserve('customer-upcoming-reminder'),null);assert.equal(f.count(),2);
});
test('overdue cooldown uses only current revision policy; reserved history blocks until interval',async t=>{
 for(const [interval,policyRevision,expected] of [[3,revision,true],[7,revision,false],[3,'obsolete',false]]){
  const f=await fixture(t);f.grant('customer-overdue-reminder');
  const key=createHash('sha256').update(JSON.stringify(['ARS customer daily reminder v1','owner','shop','customer',past(4)])).digest('hex');
  const now=Math.floor(Date.now()/1000)-4*86400;
  f.sql.prepare('INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state) VALUES(?,?,?,?,?,?,?,?,?)').run('owner',key,'device',1,'customer-overdue-reminder','prior',Math.floor(now/86400),now,'reserved');
  f.sql.prepare('INSERT INTO mail_customer_reminder_policy(owner_id,shop_id,customer_id,overdue_days,preference_revision) VALUES(?,?,?,?,?)').run('owner','shop','customer',interval,policyRevision);
  assert.equal(Boolean(await f.reserve('customer-overdue-reminder')),expected);
 }
});
test('stale periods and invalid quotas never reserve',async t=>{
 const f=await fixture(t);for(const k of ['customer-monthly-statement','customer-settled-account','customer-due-reminder','customer-invoice'])f.grant(k);
 assert.equal(await f.reserve('customer-monthly-statement',{source:'2000-01'}),null);
 assert.equal(await f.reserve('customer-settled-account',{settlementDay:past(1)}),null);
 assert.equal(await f.reserve('customer-due-reminder',{source:past(1)}),null);
 assert.equal(await f.reserve('customer-invoice',{limit:0}),null);assert.equal(f.count(),0);
});
