import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {hashInstallationCredential,authorizeMailInstallation,reserveMailDelivery} from '../cloud/mail-relay/delivery-ledger.mjs';
import {rotateMailCredential} from '../cloud/mail-relay/renewal.mjs';
const token=()=>randomBytes(32).toString('base64url');
const now=()=>Math.floor(Date.now()/1000);
async function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/0001_delivery.sql',import.meta.url),'utf8'));
 const DB={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 const currentToken=token(),nextToken=token();
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-1','owner@example.com',1,1,1,10);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-1','owner-1',1,await hashInstallationCredential(currentToken),'notifications',now()+3600,0);
 return {sql,DB,currentToken,nextToken};
}
test('renewal rotates credential without changing owner or replay ledger',async()=>{
 const f=await fixture();try{
  const old=await authorizeMailInstallation(f.DB,f.currentToken,'invoice');
  assert.ok(await reserveMailDelivery(f.DB,old,'inv-1',20));
  assert.deepEqual(await rotateMailCredential(f.DB,f),{state:'rotated'});
  assert.equal(await authorizeMailInstallation(f.DB,f.currentToken,'invoice'),null);
  const replacement=await authorizeMailInstallation(f.DB,f.nextToken,'invoice');
  assert.equal(replacement.ownerId,old.ownerId);
  assert.equal(replacement.installationId,old.installationId);
  assert.equal(replacement.revision,old.revision);
  assert.equal(await reserveMailDelivery(f.DB,replacement,'inv-1',20),null);
  assert.ok(await reserveMailDelivery(f.DB,replacement,'inv-2',20));
  assert.ok(f.sql.prepare('SELECT expires_at FROM mail_installations').get().expires_at>=now()+2591998);
  assert.deepEqual(await rotateMailCredential(f.DB,f),{state:'not-confirmed'});
 }finally{f.sql.close();}
});
test('renewal refuses expired, revoked, unverified, premature and changed owner credentials',async()=>{
 for(const change of ['UPDATE mail_installations SET expires_at=1','UPDATE mail_installations SET revoked=1','UPDATE mail_owners SET verified=0','UPDATE mail_owners SET enabled=0','UPDATE mail_owners SET revision=2','UPDATE mail_installations SET scope=\'verification\'','UPDATE mail_installations SET expires_at=9999999999']){
  const f=await fixture();try{
   f.sql.exec(change);
   assert.deepEqual(await rotateMailCredential(f.DB,f),{state:'not-confirmed'});
   assert.equal(f.sql.prepare('SELECT credential_hash FROM mail_installations').get().credential_hash,await hashInstallationCredential(f.currentToken));
  }finally{f.sql.close();}
 }
});
test('collision and concurrent rotations never replace multiple installations',async()=>{
 const f=await fixture();try{
  const collision=token();
  f.sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-2','second@example.com',1,1,1,10);
  f.sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-2','owner-2',1,await hashInstallationCredential(collision),'notifications',now()+3600,0);
  assert.deepEqual(await rotateMailCredential(f.DB,{currentToken:f.currentToken,nextToken:collision}),{state:'not-confirmed'});
  const alternative=token();
  const results=await Promise.all([f.nextToken,alternative].map(nextToken=>rotateMailCredential(f.DB,{currentToken:f.currentToken,nextToken})));
  assert.equal(results.filter(r=>r.state==='rotated').length,1);
  assert.equal((await authorizeMailInstallation(f.DB,collision,'invoice')).ownerId,'owner-2');
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,2);
 }finally{f.sql.close();}
});
