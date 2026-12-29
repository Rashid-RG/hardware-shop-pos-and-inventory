import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {stripTypeScriptTypes} from 'node:module';
import {installTransactionFence} from '../backend/transactionFence.ts';
import {queueTestInvoiceAtSale} from '../backend/services/testCustomerInvoice.mjs';
import {validNotificationEmail} from '../backend/services/businessEmail.mjs';
import {holdCustomerPaymentEmail,holdCustomerRegistrationEmail,holdProductionInvoice} from '../backend/services/customerEmailDelivery.mjs';
import {enqueueInvoiceOwnerEmail} from '../backend/services/businessEmailOutbox.mjs';

const sale={id:'tx-demo',shopId:'shop',customerId:'buyer',invoiceNumber:'test-invoice',total:3300};
const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const body=stripTypeScriptTypes(source.slice(source.indexOf('function saleNotifications('),source.indexOf('const testServiceBuild=')));
function notify(enabled=true){
 const make=Function('invoiceProfile','invoiceTest','customerEmailHeldStaging','queueTestInvoiceAtSale',body+';return saleNotifications')(null,()=>enabled,()=>false,queueTestInvoiceAtSale);
 return make((client,invoice)=>enqueueInvoiceOwnerEmail(client,invoice,'Test'));
}
const point='SAVEPOINT customer_invoice_mail',undo='ROLLBACK TO '+point,finish='RELEASE '+point;
async function setup(opt={}){
 const pool=new EventEmitter(),events=[],jobs=new Set(),released=[];
 const raw={release(e){released.push(e);},async query(q,args){
  events.push(q);
  if(q===opt.fail)throw Error('simulated boundary error');
  if(q.startsWith('SELECT o.email'))return {rows:[{email:'owner@example.com',revision:randomUUID()}]};
  if(q.startsWith('SELECT email,created_at'))return {rows:[{email:Object.hasOwn(opt,'email')?opt.email:'buyer@example.com',incarnation:'2026-01-01'}]};
  if(q.startsWith('SELECT revision,kinds'))return {rows:opt.noConsent?[]:[{revision:randomUUID(),kinds:['invoice']}]};
  if(q.startsWith('SELECT 1 FROM ars_customer_email_verification'))return {rowCount:opt.unverified?0:1};
  if(q.startsWith('SELECT 1 FROM sales_transactions'))return {rowCount:1};
  if(q.startsWith('INSERT INTO ars_customer_email_outbox')){
   if(opt.queueError)throw Error('queue unavailable');
   assert.equal(args[7],sale.id);
   if(jobs.has(args[0]))return {rowCount:0};
   jobs.add(args[0]);return {rowCount:1};
  }
  return {command:q.split(' ')[0]};
 }};
 pool.connect=async()=>raw;
 installTransactionFence(pool,async()=>events.push('writer'),async()=>events.push('admit'),async()=>{
  events.push('verify');if(opt.lost)throw Error('lost writer');
 },undefined,async()=>{events.push('prepare');return ()=>events.push('ack');},()=>!!opt.readOnly);
 pool.emit('connect',raw);
 return {c:await pool.connect(),events,released,jobs,pool};
}
test('real TEST checkout callback and transaction guard allow exactly one eligible customer job and retain commit evidence',async()=>{
 const {c,events,jobs,released}=await setup();
 await c.query('BEGIN');await notify()(c,sale);
 assert.equal(jobs.size,1);
 assert.equal(await queueTestInvoiceAtSale(c,sale),false);
 await c.query('COMMIT');c.release();
 assert.deepEqual(events.slice(-6),[finish,'verify','prepare','writer','COMMIT','ack']);
 const owner=events.findIndex(q=>q.startsWith('INSERT INTO ars_business_email_outbox'));
 assert.ok(owner>=0 && owner<events.indexOf(point));
 assert.equal(jobs.size,1);assert.deepEqual(released,[undefined]);
});
test('failed mail insertion rolls back just the mail operation and leaves the sale able to commit',async()=>{
 const {c,events,jobs}=await setup({queueError:true});
 await c.query('BEGIN');await notify()(c,sale);await c.query('COMMIT');
 assert.deepEqual(events.slice(-7),[undo,finish,'verify','prepare','writer','COMMIT','ack']);
 assert.equal(jobs.size,0);c.release();
});
test('withdrawn consent, unverified mailbox, disabled profile and walk-in cannot enqueue',async()=>{
 for(const opt of [{noConsent:true},{unverified:true},{disabled:true},{walkin:true}]){
  const {c,jobs,events}=await setup(opt);
  await c.query('BEGIN');await notify(!opt.disabled)(c,opt.walkin?{...sale,customerId:'cust-walkin'}:sale);
  await c.query('COMMIT');c.release();assert.equal(jobs.size,0);
  assert.equal(events.includes(point),!(opt.disabled||opt.walkin));
 }
});
test('savepoint boundary failures prevent commit and force the full rollback',async()=>{
 for(const fail of [point,undo,finish]){
  const {c,events}=await setup({fail,queueError:fail===undo});
  await c.query('BEGIN');
  await assert.rejects(notify()(c,sale),/boundary error/);
  await assert.rejects(c.query('COMMIT'),/Roll back/);await c.query('ROLLBACK');
  assert.equal(events.includes('COMMIT'),false);assert.equal(events.at(-1),'ROLLBACK');c.release();
 }
});
test('the writer check remains mandatory even after the queue succeeds',async()=>{
 const {c,events}=await setup({lost:true});
 await c.query('BEGIN');await notify()(c,sale);
 await assert.rejects(c.query('COMMIT'),/lost writer/);await c.query('ROLLBACK');c.release();
 assert.equal(events.includes('COMMIT'),false);assert.equal(events.includes('ack'),false);
});
test('the public client and pool still reject raw savepoints. Reads and unfenced sessions cannot queue',async()=>{
 for(const opt of [{},{readOnly:true},{explicit:true}]){
  const {c,pool,events}=await setup(opt);
  await assert.rejects(queueTestInvoiceAtSale(c,sale),/idle, admitted/);
  await c.query(opt.explicit?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');
  for(const q of [point,undo,finish,'SAVEPOINT other']){
   await assert.rejects(c.query(q),/Unsupported/);
   await assert.rejects(pool.query(q),/Unsupported/);
  }
  if(opt.readOnly||opt.explicit)await assert.rejects(queueTestInvoiceAtSale(c,sale),/idle, admitted/);
  await c.query('ROLLBACK');c.release();assert.equal(events.includes(point),false);
 }
});
test('queue scope is exclusive and cannot be reused or submit transaction boundaries',async()=>{
 const {c,events}=await setup();
 await c.query('BEGIN');
 let saved;
 await c.withTestInvoiceQueue(async scoped=>{
  saved=scoped;
  await assert.rejects(c.query('COMMIT'),/in progress/);
  await assert.rejects(c.query('SELECT 1'),/admitted/);
  await assert.rejects(c.withTestInvoiceQueue(async()=>true),/idle/);
  await assert.rejects(scoped.query('SELECT 1; COMMIT',[]),/Invalid/);
  await assert.rejects(scoped.query('COMMIT',[]),/Invalid/);
  await assert.rejects(scoped.query('INSERT INTO products VALUES ($1)',[1]),/Invalid/);
  return false;
 });
 await assert.rejects(saved.query('SELECT 1',[]),/Invalid/);
 await c.query('ROLLBACK');c.release();
 assert.deepEqual(events,['BEGIN','admit',point,finish,'ROLLBACK']);
});

test('pending checkout statements block entry, and a failed queue boundary cannot be ignored on a reused connection',async()=>{
 const opt={fail:point};
 const {c,events}=await setup(opt);
 await c.query('BEGIN');
 const active=c.query('SELECT 1');
 await assert.rejects(queueTestInvoiceAtSale(c,sale),/idle, admitted/);
 await active;
 await assert.rejects(queueTestInvoiceAtSale(c,sale),/boundary error/);
 await assert.rejects(c.query('SELECT 1'),/Roll back/);
 await c.query('ROLLBACK');
 opt.fail=undefined;
 await c.query('BEGIN');
 assert.equal(await queueTestInvoiceAtSale(c,sale),true);
 await c.query('COMMIT');c.release();
 assert.equal(events.filter(e=>e==='COMMIT').length,1);
});

test('named customers without a mailbox can complete checkout without customer delivery attempts',async()=>{
 for(const email of [undefined,null,'','   ','-']){
  const {c,jobs,events}=await setup({email});
  await c.query('BEGIN');
  await notify()(c,sale);
  await c.query('COMMIT');c.release();
  assert.equal(jobs.size,0);
  assert.ok(events.some(sql=>sql.startsWith('SELECT email,created_at')));
  assert.ok(!events.some(sql=>/ars_customer_email_(preferences|verification|outbox)/.test(sql)));
  assert.deepEqual(events.slice(-6),[finish,'verify','prepare','writer','COMMIT','ack']);
  const db={query:async sql=>{
   assert.match(sql,/^SELECT email,created_at/);
   return {rows:[{email,incarnation:'2026-01-01'}]};
  }};
  assert.equal(await holdCustomerPaymentEmail(db,{...sale,paymentId:'paid'}),false);
  assert.equal(await holdCustomerRegistrationEmail(db,sale),false);
  assert.equal(await holdProductionInvoice(db,{...sale,invoiceId:sale.id},randomUUID()),false);
 }
});

test('customer creation and contact edits allow an omitted or blank address and later accept a valid email',async()=>{
 const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
 const routes=section("async function scheduleSavedAddress(","// Retain consent revocation")+
   section("app.put('/api/customers/:id/profile',","// Employees Routes");
 let add,edit,stored,owner=false,fail=false;
 const queued=[],revision=randomUUID();
 const app={post:(path,guard,handler)=>{add=handler;},put:(path,guard,handler)=>{edit=handler;}};
 const deps={app,requireRole:()=>{},randomUUID,validNotificationEmail,db:{customers:[]},databaseWriteHealthy:true,
  testServiceBuild:true,testMailSetup:{signup:()=>true,id:()=>revision},pool:{},
  ownerEmailAccount:()=>owner?{id:'owner'}:undefined,
  scheduleInvoiceLink:async(db,args)=>{if(fail)throw Error('simulated optional mail failure');queued.push(args);},
  getActiveShopContext:()=>({activeShopId:'shop'}),retainInstalledCustomerConsentRevocation:()=>{},
  insertCustomer:async value=>{stored=value;},loadStateFromNormalized:async()=>({customers:[stored]}),
  updateCustomerContact:async(id,shop,details)=>{stored={...stored,...details};}};
 Function(...Object.keys(deps),stripTypeScriptTypes(routes))(...Object.values(deps));
 const send=async(handler,email)=>{
  const res={code:200,status(code){this.code=code;return this;},json(){}};
  await handler({params:{id:stored?.id},body:{name:'Test shop',...(email===undefined?{}:{email})},authUser:{role:owner?'Super Admin':'Store Manager'}},res);
  return res.code;
 };
 for(const email of [undefined,'','  ',null]){
  assert.equal(await send(add,email),200);assert.equal(stored.email,'');
  assert.equal(await send(edit,'sales@example.test'),200);assert.equal(stored.email,'sales@example.test');
  assert.equal(await send(edit,'invalid'),400);
  assert.equal(await send(edit,email),200);assert.equal(stored.email,'');
 }
 assert.deepEqual(queued,[]);
 owner=true;
 assert.equal(await send(add,''),200);
 assert.equal(await send(edit,'buyer@example.test'),200);
 assert.equal(await send(edit,'buyer@example.test'),200);
 assert.deepEqual(queued,[{shopId:'shop',customerId:stored.id,email:'buyer@example.test',owner:revision,actor:'owner'}]);
 assert.equal(await send(add,'new@example.test'),200);
 assert.equal(queued.length,2);
 fail=true;
 assert.equal(await send(edit,'corrected@example.test'),200);
 assert.equal(stored.email,'corrected@example.test');
 assert.equal(await send(add,'other@example.test'),200);
 assert.equal(stored.email,'other@example.test');
});
