import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {runTrustedCustomerConsent} from '../cloud/mail-relay/operator-customer-consent.mjs';
const revision='12345678-1234-4123-8123-123456789abc',next='22345678-1234-4123-8123-123456789abc';
const base={ownerId:'owner',ownerRevision:1,shopId:'shop',customerId:'customer',preferenceRevision:revision,reviewed:true};
function fixture(){
 const sql=new DatabaseSync(':memory:');
 const dir=new URL('../cloud/mail-relay/migrations/',import.meta.url);
 for(const name of readdirSync(dir).filter(n=>n.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(name,dir),'utf8'));
 sql.prepare('INSERT INTO mail_owners VALUES(?,?,?,?,?,?)').run('owner','owner@example.com',1,1,1,10);
 sql.prepare('INSERT INTO mail_installations VALUES(?,?,?,?,?,?,?)').run('device','owner',1,'a'.repeat(64),'notifications',Math.floor(Date.now()/1000)+3600,0);
 const db={prepare(q){return {bind(...args){return {async first(){return sql.prepare(q).get(...args);}};}};}};
 const run=input=>runTrustedCustomerConsent({db,input:{...base,...input}});
 const verify=()=>sql.exec("UPDATE mail_customer_approvals SET verified_at=1,challenge_installation_id='device'");
 return {sql,run,verify};
}
test('reviewed approval is idempotent, grants require independent verification and a current installation',async()=>{
 const f=fixture();try{
  const approve={action:'approve',email:'customer@example.com'},grant={action:'grant',kind:'customer-invoice'};
  await assert.rejects(f.run({...approve,reviewed:false}));assert.equal((await f.run(approve)).state,'approved');assert.equal((await f.run(approve)).state,'approved');
  await assert.rejects(f.run({...approve,email:'other@example.com'}));await assert.rejects(f.run(grant));
  f.verify();assert.equal((await f.run(grant)).state,'granted');assert.equal((await f.run(grant)).state,'granted');
  f.sql.exec("UPDATE mail_installations SET revoked=1");await assert.rejects(f.run({...grant,kind:'customer-refund-payment'}));
 }finally{f.sql.close();}
});
test('replacement requires old revocation, resets verification and cannot revive a revoked revision',async()=>{
 const f=fixture();try{
  await f.run({action:'approve',email:'customer@example.com'});f.verify();
  await f.run({action:'grant',kind:'customer-invoice'});
  const replace={action:'replace',previousRevision:revision,preferenceRevision:next,email:'new@example.com'};
  await assert.rejects(f.run(replace));await f.run({action:'revoke'});
  await assert.rejects(f.run({action:'approve',email:'customer@example.com'}));
  await f.run(replace);await f.run(replace);
  assert.equal(f.sql.prepare('SELECT verified_at FROM mail_customer_approvals').get().verified_at,null);
  await assert.rejects(f.run({action:'grant',kind:'customer-invoice',preferenceRevision:next}));
  f.verify();await f.run({action:'grant',kind:'customer-invoice',preferenceRevision:next});
  assert.equal(f.sql.prepare('SELECT preference_revision FROM mail_customer_financial_grants').get().preference_revision,next);
  await assert.rejects(f.run({action:'replace',previousRevision:next,preferenceRevision:revision,email:'customer@example.com'}));
 }finally{f.sql.close();}
});
test('reminder policy requires verified overdue permission and is revision scoped',async()=>{
 const f=fixture();try{
  await f.run({action:'approve',email:'customer@example.com'});f.verify();
  await assert.rejects(f.run({action:'reminder-policy',overdueDays:7}));
  await f.run({action:'grant',kind:'customer-overdue-reminder'});
  await f.run({action:'reminder-policy',overdueDays:7});
  assert.deepEqual({...f.sql.prepare('SELECT overdue_days,preference_revision FROM mail_customer_reminder_policy').get()},{overdue_days:7,preference_revision:revision});
  await assert.rejects(f.run({action:'reminder-policy',overdueDays:1}));
  await f.run({action:'revoke'});await assert.rejects(f.run({action:'reminder-policy',overdueDays:3}));
 }finally{f.sql.close();}
});
