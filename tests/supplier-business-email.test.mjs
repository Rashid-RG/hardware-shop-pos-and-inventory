import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {businessEventEmail,businessEmailLogos} from '../backend/services/businessEmail.mjs';
import {enqueueBusinessOwnerEvent} from '../backend/services/businessEmailOutbox.mjs';
import {renderManagedNotification} from '../cloud/mail-relay/worker.mjs';
import {prepareManagedProviderRequest} from '../cloud/mail-relay/brevo-provider.mjs';
import {hashInstallationCredential,authorizeMailInstallation,reserveMailDelivery} from '../cloud/mail-relay/delivery-ledger.mjs';
const sample={id:'pay-1',reference:'PAY-1',supplierName:'A & B',date:'2026-12-10',amount:1250,method:'Cash'};
test('supplier notifications preserve both logos and distinguish paid funds from pending orders',()=>{
 for(const kind of ['supplier-payment','purchase-order-created']){
  const e={...sample};if(kind==='purchase-order-created')delete e.method;
  const mail=businessEventEmail({...e,kind});
  assert.match(mail.html,/A &amp; B/);
  assert.ok(mail.html.includes(businessEmailLogos.ars)&&mail.html.includes(businessEmailLogos.rsNextward));
  assert.match(mail.text,kind==='supplier-payment'?/Amount paid: LKR 1,250\.00/:/not proof of payment/);
  assert.doesNotMatch(mail.text,/Customer payment recorded/);
  const {rendered}=renderManagedNotification(kind,{shopName:'ARS',event:e});
  assert.doesNotThrow(()=>prepareManagedProviderRequest({authorizedRecipient:'owner@example.com',sender:'sender@example.com',kind,rendered}));
  assert.throws(()=>renderManagedNotification(kind,{shopName:'ARS',event:{...e,recipient:'other@example.com'}}));
 }
 assert.throws(()=>businessEventEmail({...sample,kind:'supplier-payment',method:'Pending'}));
});
test('supplier outbox binds owner, shop, stable event identity and whitelists fields',async()=>{
 const calls=[];
 const client={async query(sql,args){calls.push({sql,args});return calls.length%2?{rows:[{email:'owner@example.com',revision:'r'}]}:{rowCount:1};}};
 const event={...sample,kind:'supplier-payment',shopId:'s1',accountId:'secret',note:'private'};
 await enqueueBusinessOwnerEvent(client,event,'ARS');
 await enqueueBusinessOwnerEvent(client,event,'ARS');
 await enqueueBusinessOwnerEvent(client,{...event,shopId:'s2'},'ARS');
 assert.equal(calls[1].args[1],calls[3].args[1]);
 assert.notEqual(calls[1].args[1],calls[5].args[1]);
 const snapshot=JSON.parse(calls[1].args[5]);
 assert.equal(snapshot.event.supplierName,'A & B');
 assert.equal(snapshot.event.accountId,undefined);
 assert.equal(snapshot.event.note,undefined);
 assert.match(calls[1].sql,/ON CONFLICT DO NOTHING/);
 assert.equal(calls[1].args[4],'owner@example.com');
});
test('relay migration retains prior reservation and allows each new kind once',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  const migration=p=>readFileSync(new URL('../cloud/mail-relay/migrations/'+p,import.meta.url),'utf8');
  sql.exec(migration('0001_delivery.sql'));
  sql.exec(migration('0004_password_recovery_delivery.sql'));
  const token='A'.repeat(43);
  sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-1','owner@example.com',1,1,1,10);
  sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-1','owner-1',1,await hashInstallationCredential(token),'notifications',9999999999,0);
  const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
  const auth=await authorizeMailInstallation(db,token,'invoice');
  assert.ok(await reserveMailDelivery(db,auth,'old',10));
  const before=sql.prepare('SELECT * FROM mail_delivery_ledger').all();
  sql.exec('BEGIN');sql.exec(migration('0006_supplier_notifications.sql'));sql.exec('COMMIT');
  assert.deepEqual(sql.prepare('SELECT * FROM mail_delivery_ledger').all(),before);
  assert.equal(await reserveMailDelivery(db,auth,'old',10),null);
  for(const kind of ['supplier-payment','purchase-order-created']){
   const a=await authorizeMailInstallation(db,token,kind);
   assert.equal(a.recipient,'owner@example.com');
   assert.ok(await reserveMailDelivery(db,a,'same-source',10));
   assert.equal(await reserveMailDelivery(db,a,'same-source',10),null);
  }
  assert.equal(sql.prepare('SELECT count(*) AS n FROM mail_delivery_ledger').get().n,3);
 }finally{sql.close();}
});
test('supplier outbox hooks precede financial and order commit, never send from transaction',()=>{
 const src=readFileSync(new URL('../backend/db.ts',import.meta.url),'utf8');
 const historical=readFileSync(new URL('../backend/historicalPayables.ts',import.meta.url),'utf8');
 assert.match(src,/if\(sourceAccountId&&queueSupplierEmail\)[^\n]+\s+await client.query\('COMMIT'\)/);
 assert.match(src,/if\(queuePurchaseEmail&&po.shopId\)[^\n]+\s+await client.query\('COMMIT'\)/);
 assert.match(historical,/if\(queueSupplierEmail\)[^\n]+\s+await client.query\('COMMIT'\)/);
});
