import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {hashInstallationCredential,authorizeMailInstallation,reserveMailDelivery,settleMailDelivery} from '../cloud/mail-relay/delivery-ledger.mjs';
import {deliverRecoveryCode} from '../cloud/mail-relay/recovery-delivery.mjs';
const sqlFile=name=>readFileSync(new URL('../cloud/mail-relay/migrations/'+name,import.meta.url),'utf8');
async function fixture({ownerLimit=10,globalLimit=10,migrate=true}={}){
 const sql=new DatabaseSync(':memory:');
 sql.exec(sqlFile('0001_delivery.sql'));
 sql.exec(sqlFile('0002_verification.sql'));
 sql.exec(sqlFile('0003_enrollment.sql'));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 const token=randomBytes(32).toString('base64url'),verification=randomBytes(32).toString('base64url');
 const now=Math.floor(Date.now()/1000);
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner','owner@example.com',1,1,1,ownerLimit);
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('unverified','other@example.com',1,1,0,10);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device','owner',1,await hashInstallationCredential(token),'notifications',now+3600,0);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('verify-device','unverified',1,await hashInstallationCredential(verification),'verification',now+3600,0);
 const apply=()=>sql.exec('BEGIN;'+sqlFile('0004_password_recovery_delivery.sql')+'COMMIT;');
 if(migrate)apply();
 const calls=[],body={challengeId:randomUUID(),code:'123456'};
 const send=(overrides={})=>deliverRecoveryCode({db,token,body,apiKey:'fixture',sender:'mail@example.com',globalDailyLimit:globalLimit,fetchImpl:async(_,opts)=>{calls.push(JSON.parse(opts.body));return {status:201,json:async()=>({messageId:'fixture'})};},...overrides});
 return {sql,db,token,verification,body,calls,send,apply};
}
test('migration retains prior reservations and replay protection',async()=>{
 const f=await fixture({migrate:false});try{
  const auth=await authorizeMailInstallation(f.db,f.token,'invoice');
  const reservation=await reserveMailDelivery(f.db,auth,'old-invoice',10);
  assert.ok(reservation);assert.equal(await settleMailDelivery(f.db,reservation,'uncertain'),true);
  const before=f.sql.prepare('SELECT * FROM mail_delivery_ledger').all();
  f.apply();
  assert.deepEqual(f.sql.prepare('SELECT * FROM mail_delivery_ledger').all(),before);
  assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(await reserveMailDelivery(f.db,auth,'old-invoice',10),null);
 }finally{f.sql.close();}
});
test('one verified owner-bound submission, without persisting or returning the code',async()=>{
 const f=await fixture();try{
  const result=await f.send();
  assert.deepEqual(result,{state:'accepted'});
  assert.deepEqual(f.calls[0].to,[{email:'owner@example.com'}]);
  assert.match(f.calls[0].textContent,/123456/);
  const rows=f.sql.prepare('SELECT * FROM mail_delivery_ledger').all();
  assert.equal(rows.length,1);assert.equal(rows[0].kind,'password-recovery');
  assert.equal(rows[0].state,'accepted');
  assert.deepEqual(Object.keys(rows[0]).sort(),['attempt_id','event_key','installation_id','kind','owner_id','owner_revision','quota_day','reserved_at','settled_at','state'].sort());
  assert.equal(await authorizeMailInstallation(f.db,f.token,'password-recovery'),null);
 }finally{f.sql.close();}
});
test('wrong scope, revoked and expired credentials, arbitrary fields and malformed codes fail closed',async()=>{
 const f=await fixture();try{
  assert.equal((await f.send({token:f.verification})).state,'unauthorized');
  assert.equal((await f.send({token:randomBytes(32).toString('base64url')})).state,'unauthorized');
  for(const body of [{...f.body,to:'other@example.com'},{...f.body,password:'bad'},{...f.body,code:'12345'},{...f.body,challengeId:'invalid'}])assert.equal((await f.send({body})).state,'not-submitted');
  f.sql.prepare('UPDATE mail_installations SET revoked=1 WHERE installation_id=?').run('device');
  assert.equal((await f.send()).state,'unauthorized');
  f.sql.prepare('UPDATE mail_installations SET revoked=0,expires_at=1 WHERE installation_id=?').run('device');
  assert.equal((await f.send()).state,'unauthorized');
  assert.equal(f.calls.length,0);
 }finally{f.sql.close();}
});
test('concurrent challenges, durable cooldown, and lost provider response do not resend',async()=>{
 const f=await fixture();try{
  const failure=async()=>{f.calls.push('lost');throw Error('lost response');};
  const secondBody={...f.body,challengeId:randomUUID()};
  const results=await Promise.all([f.send({fetchImpl:failure}),f.send({body:secondBody,fetchImpl:failure})]);
  const winner=results[0].state==='uncertain'?f.body:secondBody;
  assert.deepEqual(results.map(x=>x.state).sort(),['held-for-review','uncertain']);
  assert.equal(f.calls.length,1);
  assert.equal((await f.send()).state,'held-for-review');
  f.sql.prepare('UPDATE mail_delivery_ledger SET reserved_at=reserved_at-301').run();
  const rows=f.sql.prepare('SELECT event_key FROM mail_delivery_ledger').all();
  assert.equal(rows.length,1);
  assert.equal((await f.send({body:winner})).state,'held-for-review');
  assert.equal(f.calls.length,1);
  // A different challenge is permitted only after the cooldown.
  assert.equal((await f.send({body:{...f.body,challengeId:randomUUID()}})).state,'accepted');
  assert.equal(f.calls.length,2);
 }finally{f.sql.close();}
});
test('recovery and invoice delivery share owner and global quotas in both directions',async()=>{
 for(const limits of [{ownerLimit:1},{globalLimit:1}]){
  const first=await fixture(limits);try{
   const auth=await authorizeMailInstallation(first.db,first.token,'invoice');
   assert.ok(await reserveMailDelivery(first.db,auth,'invoice',limits.globalLimit||10));
   assert.equal((await first.send()).state,'held-for-review');assert.equal(first.calls.length,0);
  }finally{first.sql.close();}
  const second=await fixture(limits);try{
   assert.equal((await second.send()).state,'accepted');
   const auth=await authorizeMailInstallation(second.db,second.token,'invoice');
   assert.equal(await reserveMailDelivery(second.db,auth,'invoice',limits.globalLimit||10),null);
  }finally{second.sql.close();}
 }
});
