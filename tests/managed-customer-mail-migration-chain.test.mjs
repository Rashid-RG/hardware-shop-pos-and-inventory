import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
test('full relay migration chain preserves historical reservations, grants and revocation tombstones',()=>{
 const db=new DatabaseSync(':memory:');try{
  const dir=new URL('../cloud/mail-relay/migrations/',import.meta.url),names=readdirSync(dir).filter(n=>n.endsWith('.sql')).sort();
  assert.equal(names.length,25);
  assert.ok(names.includes('20261218_same_setup_reissue.sql'));
  for(const name of names){
   db.exec(readFileSync(new URL(name,dir),'utf8'));
   if(name.startsWith('0008_')){
    db.prepare('INSERT INTO mail_owners(owner_id,email,revision,enabled,verified,daily_limit) VALUES(?,?,?,?,?,?)').run('owner','owner@example.com',1,1,1,10);
    db.prepare('INSERT INTO mail_installations(installation_id,owner_id,owner_revision,credential_hash,scope,expires_at,revoked) VALUES(?,?,?,?,?,?,?)').run('device','owner',1,'a'.repeat(64),'notifications',2000000000,0);
    db.prepare('INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled) VALUES(?,?,?,?,?,?,1)').run('owner',1,'shop','customer','12345678-1234-4123-8123-123456789abc','customer@example.com');
    db.prepare('INSERT INTO mail_customer_financial_grants(owner_id,shop_id,customer_id,owner_revision,preference_revision,kind,enabled) VALUES(?,?,?,?,?,?,1)').run('owner','shop','customer',1,'12345678-1234-4123-8123-123456789abc','customer-invoice');
    for(const [i,state] of ['reserved','accepted','uncertain'].entries())db.prepare('INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,settled_at,state) VALUES(?,?,?,?,?,?,?,?,?,?)').run('owner',String(i+1).repeat(64),'device',1,'customer-invoice','attempt-'+i,100,1000,state==='reserved'?null:1001,state);
   }
   if(name.startsWith('0009_'))db.prepare('INSERT INTO mail_customer_revocations VALUES(?,?,?)').run('owner','f'.repeat(64),1000);
   if(name.startsWith('0013_'))db.prepare('INSERT INTO mail_customer_reminder_policy(owner_id,shop_id,customer_id,overdue_days) VALUES(?,?,?,?)').run('owner','shop','customer',7);
  }
  const trigger=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name=?");
  for(const name of ['mail_invoice_mailbox_confirm','mail_signup_rotate_proof','mail_invoice_authorize','mail_invoice_revoke','mail_moved_proof_rotation','mail_signup_confirm','mail_reissue_no_update','mail_reissue_no_delete','mail_reissue_no_insert_replay','mail_invite_replace_or_reissue']){
   assert.ok(trigger.get(name),'Missing invitation safeguard '+name);
  }
  assert.equal(trigger.get('mail_invite_replace_expired'),undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mail_invite_reissues').get().n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('SELECT state FROM mail_delivery_ledger ORDER BY attempt_id').all().map(x=>x.state),['reserved','accepted','uncertain']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mail_customer_financial_grants').get().n,1);
  assert.equal(db.prepare('SELECT enabled FROM mail_customer_financial_grants').get().enabled,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mail_customer_revocations').get().n,1);
  assert.equal(db.prepare('SELECT preference_revision FROM mail_customer_reminder_policy').get().preference_revision,null);
  for(const k of ['customer-refund-payment','customer-monthly-statement','customer-fifo-receipt'])assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mail_customer_financial_grants WHERE kind=?').get(k).n,0);
 }finally{db.close();}
});
