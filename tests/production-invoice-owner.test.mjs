import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {desktopInvoiceProfile} from '../backend/services/desktopInvoiceProfile.mjs';
import {readProductionInvoiceOwner} from '../backend/services/productionInvoiceOwner.mjs';

for(const transport of ['managed','smtp'])test('invoice owner check is read only and pinned to '+transport,async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const revision=randomUUID(),account={id:'owner',email:'owner@example.invalid',passwordHash:'fixture'};
 const env={ARS_PRODUCTION_INVOICES_ENABLED:'true',ARS_INVOICE_SETUP_ID:randomUUID(),ARS_INVOICE_OWNER_REVISION:revision,
  ARS_LISTEN_HOST:'127.0.0.1',ARS_INVOICE_OWNER_TRANSPORT:transport,ARS_INVOICE_ACTIVATED_AT:String(Date.now()-1000)};
 const build={arsWindowsInvoiceProtocol:'production-invoices-v1',arsProductionWorkersSubdomain:'fixture'};
 const profile=desktopInvoiceProfile(build,env);
 assert.equal(profile.scope.ownerTransport,transport);
 assert.equal(desktopInvoiceProfile(build,{...env,ARS_INVOICE_OWNER_TRANSPORT:'other'}),null);
 db.exec(`CREATE TABLE users(id,created_at,email,role,password_hash);
 CREATE TABLE ars_business_email_owner(id,user_id,user_created_at,email,revision,enabled,verified_at,transport);
 INSERT INTO users VALUES('owner',1,'owner@example.invalid','Super Admin','fixture')`);
 db.prepare("INSERT INTO ars_business_email_owner SELECT 'owner',id,created_at,email,?,1,2,? FROM users").run(revision,transport);
 const client={query(sql,args){
  assert.match(sql,/^SELECT /);
  return {rows:db.prepare(sql.replace(/\$\d+/g,'?')).all(...args)};
 }};
 const read=who=>readProductionInvoiceOwner(client,profile.scope,who);
 assert.equal((await read()).revision,revision);
 assert.equal((await read(account)).email,account.email);
 for(const patch of [{id:'different'},{email:'wrong@example.invalid'},{passwordHash:'changed'}])
  assert.equal(await read({...account,...patch}),null);
 for(const change of ["users SET role='Staff'","users SET created_at=3","users SET email='other@example.invalid'",
  "ars_business_email_owner SET transport='other'","ars_business_email_owner SET revision='other'",
  'ars_business_email_owner SET enabled=0','ars_business_email_owner SET verified_at=NULL']){
  db.exec('SAVEPOINT change_owner; UPDATE '+change);
  assert.equal(await read(),null);
  assert.equal(await read(account),null);
  db.exec('ROLLBACK TO change_owner; RELEASE change_owner');
 }
 assert.equal((await read()).email,account.email);
 env.ARS_INVOICE_OWNER_TRANSPORT=transport==='managed'?'smtp':'managed';
 assert.equal(profile.allowed(),false);
});
