import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {hashInstallationCredential,authorizeMailInstallation,reserveMailDelivery,settleMailDelivery} from '../cloud/mail-relay/delivery-ledger.mjs';

const schema=readFileSync(new URL('../cloud/mail-relay/migrations/0001_delivery.sql',import.meta.url),'utf8');
const token='A'.repeat(43),other='B'.repeat(43);
async function fixture({verified=1,scope='notifications',limit=3}={}){
 const sql=new DatabaseSync(':memory:');
 sql.exec(schema);
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-1','owner@example.com',1,1,verified,limit);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-1','owner-1',1,await hashInstallationCredential(token),scope,Math.floor(Date.now()/1000)+600,0);
 return {sql,db};
}
test('verification credential cannot send invoice or password reset',async()=>{
 const {sql,db}=await fixture({verified:0,scope:'verification'});
 try{
  const auth=await authorizeMailInstallation(db,token,'owner-verification');
  assert.equal(auth.recipient,'owner@example.com');
  assert.equal(await authorizeMailInstallation(db,token,'invoice'),null);
  assert.equal(await authorizeMailInstallation(db,token,'password-recovery'),null);
  assert.equal(await authorizeMailInstallation(db,other,'owner-verification'),null);
  assert.equal(await authorizeMailInstallation(db,'invalid','owner-verification'),null);
  assert.ok(await reserveMailDelivery(db,auth,'challenge-1',10));
  sql.exec('UPDATE mail_owners SET verified=1');
  assert.equal(await authorizeMailInstallation(db,token,'owner-verification'),null);
  assert.equal(await reserveMailDelivery(db,auth,'challenge-2',10),null);
 }finally{sql.close();}
});
test('reservation rechecks revocation, expiry, recipient and owner revision',async()=>{
 const {sql,db}=await fixture();
 try{
  const auth=await authorizeMailInstallation(db,token,'invoice');
  assert.equal(await reserveMailDelivery(db,{...auth,recipient:'other@example.com'},'invoice-1',10),null);
  sql.exec('UPDATE mail_installations SET revoked=1');
  assert.equal(await reserveMailDelivery(db,auth,'invoice-1',10),null);
  assert.equal(await authorizeMailInstallation(db,token,'invoice'),null);
  sql.exec('UPDATE mail_installations SET revoked=0,expires_at=0');
  assert.equal(await reserveMailDelivery(db,auth,'invoice-1',10),null);
  sql.exec('UPDATE mail_installations SET expires_at=9999999999; UPDATE mail_owners SET revision=2');
  assert.equal(await reserveMailDelivery(db,auth,'invoice-1',10),null);
  assert.equal(await authorizeMailInstallation(db,token,'invoice'),null);
 }finally{sql.close();}
});
test('concurrent reservation and credential rotation cannot duplicate a reserved event',async()=>{
 const {sql,db}=await fixture();
 try{
  const auth=await authorizeMailInstallation(db,token,'invoice');
  const results=await Promise.all(Array.from({length:8},()=>reserveMailDelivery(db,auth,'invoice-1',10)));
  assert.equal(results.filter(Boolean).length,1);
  const reservation=results.find(Boolean);
  assert.equal(await settleMailDelivery(db,{...reservation,attemptId:'wrong'},'accepted'),false);
  assert.equal(await settleMailDelivery(db,reservation,'uncertain'),true);
  assert.equal(await settleMailDelivery(db,reservation,'accepted'),false);
  sql.exec('UPDATE mail_owners SET revision=2; UPDATE mail_installations SET revoked=1');
  sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-2','owner-1',2,await hashInstallationCredential(other),'notifications',9999999999,0);
  const replacement=await authorizeMailInstallation(db,other,'invoice');
  assert.equal(await reserveMailDelivery(db,replacement,'invoice-1',10),null);
  assert.ok(await reserveMailDelivery(db,replacement,'invoice-2',10));
  assert.equal(sql.prepare('SELECT count(*) AS n FROM mail_delivery_ledger').get().n,2);
 }finally{sql.close();}
});
test('owner and global quota count even abandoned reservations',async()=>{
 const {sql,db}=await fixture({limit:1});
 try{
  const auth=await authorizeMailInstallation(db,token,'invoice');
  assert.ok(await reserveMailDelivery(db,auth,'invoice-1',2));
  assert.equal(await reserveMailDelivery(db,auth,'invoice-2',2),null);
  sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-2','second@example.com',1,1,1,5);
  sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-2','owner-2',1,await hashInstallationCredential(other),'notifications',9999999999,0);
  const second=await authorizeMailInstallation(db,other,'invoice');
  assert.ok(await reserveMailDelivery(db,second,'invoice-1',2));
  assert.equal(await reserveMailDelivery(db,second,'invoice-2',2),null);
  assert.equal(await reserveMailDelivery(db,auth,'invoice-1',100),null);
 }finally{sql.close();}
});
test('database stores hash and minimal delivery metadata, not invoice content or credentials',async()=>{
 const {sql,db}=await fixture();
 try{
  const auth=await authorizeMailInstallation(db,token,'invoice');
  const reservation=await reserveMailDelivery(db,auth,'invoice-1',10);
  assert.ok(reservation);
  assert.equal(await settleMailDelivery(db,reservation,'accepted'),true);
  const row=sql.prepare('SELECT * FROM mail_delivery_ledger').get();
  assert.equal(row.state,'accepted');
  assert.notEqual(row.event_key,'invoice-1');
  assert.equal(Object.hasOwn(row,'recipient'),false);
  assert.equal(Object.hasOwn(row,'payload'),false);
  assert.notEqual(sql.prepare('SELECT credential_hash FROM mail_installations').get().credential_hash,token);
 }finally{sql.close();}
});
