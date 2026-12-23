import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {invoiceDeliveryStatus} from '../backend/services/invoiceDeliveryStatus.mjs';
import {productionInvoiceWorkDue} from '../backend/services/customerEmailWorker.mjs';

test('cashier sees a local status without recipient details or a second send',async t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const id=randomUUID(),job='production:'+id+':one';
 db.exec(`CREATE TABLE ars_customer_email_outbox(id,shop_id,kind,source_id,state);
 CREATE TABLE ars_customer_email_attempts(job_id,shop_id,state);
 CREATE TABLE ars_customer_email_preflight(job_id,shop_id,next_attempt_at);`);
 const pool={query(sql,args){
  assert.match(sql,/^SELECT /);
  return {rows:db.prepare(sql.replace(/\$\d+/g,'?')).all(...args)};
 }};
 const read=()=>invoiceDeliveryStatus(pool,'shop','invoice',id);
 assert.equal(await read(),'none');
 db.prepare("INSERT INTO ars_customer_email_outbox VALUES(?,'shop','invoice','invoice','held')").run(job);
 assert.equal(await invoiceDeliveryStatus(pool,'other','invoice',id),'none');
 assert.equal(await invoiceDeliveryStatus(pool,'shop','other',id),'none');
 assert.equal(await invoiceDeliveryStatus(pool,'shop','invoice',null),'paused');
 assert.equal(await invoiceDeliveryStatus(pool,'shop','invoice',randomUUID()),'paused');
 assert.equal(await read(),'queued');
 db.prepare("INSERT INTO ars_customer_email_preflight VALUES(?,'shop',1)").run(job);
 assert.equal(await read(),'deferred');
 db.prepare("INSERT INTO ars_customer_email_attempts VALUES(?,'shop','submitting')").run(job);
 assert.equal(await read(),'submitting');
 db.exec("UPDATE ars_customer_email_attempts SET state='uncertain'");
 assert.equal(await read(),'review');
 db.exec("UPDATE ars_customer_email_attempts SET state='accepted'");
 assert.equal(await read(),'accepted');
 db.exec('DROP TABLE ars_customer_email_attempts');
 assert.equal(await read(),'unavailable');
});

test('background work query is scoped to a valid production setup',async()=>{
 const id=randomUUID();
 let reads=0;
 const pool={query(sql,args){
  reads++;
  assert.deepEqual(args,['production:'+id+':']);
  assert.match(sql,/starts_with\(o.id,\$1\)/);
  assert.match(sql,/next_attempt_at>NOW/);
  assert.match(sql,/state='submitting' AND starts_with\(job_id,\$1\)/);
  return {rows:[{due:reads===2}]};
 }};
 assert.equal(await productionInvoiceWorkDue(pool,'invalid'),false);
 assert.equal(await productionInvoiceWorkDue(pool,id),false);
 assert.equal(await productionInvoiceWorkDue(pool,id),true);
 assert.equal(reads,2);
});

test('manual share rechecks automatic delivery before TEST handling or SMTP, including stale clients',async()=>{
 const {readFileSync}=await import('node:fs');
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const route=server.slice(server.indexOf("app.post('/api/transactions/:id/share/email'"),server.indexOf('  const copyType = normalizeInvoiceCopyType',server.indexOf("app.post('/api/transactions/:id/share/email'")));
 const start=route.indexOf('  if(invoiceServiceBuild)');
 const end=route.indexOf('  if(installedTestOwnerProfile()');
 assert.ok(start>0&&end>start);
 const check=Function('invoiceServiceBuild','invoiceDeliveryStatus','pool','activeShopId','tx','res',
  'return (async()=>{'+route.slice(start,end)+'return "manual";})()');
 const response={status(code){return {json:()=>code};}};
 for(const state of ['queued','submitting','review','accepted','paused','deferred','unavailable','none']){
  const lookup=async(_,shop,id)=>{assert.equal(shop,'shop');assert.equal(id,'sale');return state;};
  assert.equal(await check(true,lookup,{},'shop',{id:'sale'},response),state==='none'?'manual':state==='unavailable'?503:409);
 }
 assert.equal(await check(false,assert.fail,{},'shop',{id:'sale'},response),'manual');
});
