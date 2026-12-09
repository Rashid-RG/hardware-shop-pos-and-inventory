import test from 'node:test';
import assert from 'node:assert/strict';
import {runInvoiceEmailWorker} from '../backend/services/businessEmailWorker.mjs';
import {createManagedOutboxAdapter} from '../backend/services/managedOutboxAdapter.mjs';
import {dailyDigestSource} from '../backend/services/businessEmailOutbox.mjs';

const binding={credentialId:'b'.repeat(8)+'-bbbb-4bbb-8bbb-'+'b'.repeat(12),ownerRevision:'a'.repeat(8)+'-aaaa-4aaa-8aaa-'+'a'.repeat(12),ownerId:'owner-1',installationId:'device-1',email:'owner@example.com'};
const invoice={id:'tx-1',shopId:'shop-1',invoiceNumber:'10010',customerName:'Example Customer',date:'2026-12-09',paymentMethod:'Cash',total:500,customerEmail:'private@example.com',privateNote:'private note'};
const pdf=Buffer.from('%PDF-1.4\n%%EOF');
function fixture({offline=false,ambiguous=false,mismatch=false,allowReserve=true}={}){
 const calls=[],submissions=[];
 const job={id:'invoice-owner:tx-1',attempt_id:'attempt-1',invoice_id:invoice.id,shop_id:invoice.shopId,owner_revision:binding.ownerRevision,recipient:binding.email,snapshot:{schema:1,shopName:'ARS',invoice:{...invoice}}};
 const db={async query(sql,args){if(sql.startsWith('WITH candidate')){calls.push('claim');return {rows:[job]};}if(sql.includes("SET state='sending'")){calls.push('intent');return {rowCount:1};}if(args?.length===4){calls.push(args[2]);return {rowCount:1};}calls.push('recover');return {rowCount:0};}};
 const client={async inspectCredential(id,email){calls.push('verify');assert.equal(id,binding.credentialId);assert.equal(email,binding.email);return offline?{state:'unavailable'}:{state:'authorized',ownerId:mismatch?'wrong-owner':binding.ownerId,installationId:binding.installationId};},async submitNotification(args){calls.push('send');submissions.push(args);return {state:ambiguous?'held-for-review':'accepted'};}};
 const managed=createManagedOutboxAdapter({client,binding});
 const options={db,allowed:()=>true,managed,render:async()=>pdf,reserveDelivery:async()=>{calls.push('reserve');return allowReserve;}};
 return {calls,submissions,job,managed,options};
}
test('managed invoice uses saved snapshot and durable local send intent before provider submission',async()=>{
 const f=fixture();
 assert.equal(await runInvoiceEmailWorker(f.options),'accepted');
 assert.deepEqual(f.calls,['recover','claim','verify','intent','reserve','send','accepted']);
 const m=f.submissions[0];
 assert.equal(m.expectedOwnerId,binding.ownerId);
 assert.equal(m.expectedInstallationId,binding.installationId);
 assert.equal(m.expectedEmail,binding.email);
 assert.equal(m.snapshot.invoice.id,invoice.id);
 assert.equal(m.snapshot.invoice.total,500);
 assert.equal(m.snapshot.attachment.content,pdf.toString('base64'));
 assert.equal(Object.hasOwn(m.snapshot.invoice,'customerEmail'),false);
 assert.equal(Object.hasOwn(m.snapshot.invoice,'privateNote'),false);
});
test('offline or wrong central identity is a safe preflight retry',async()=>{
 for(const flags of [{offline:true},{mismatch:true}]){
  const f=fixture(flags);
  assert.equal(await runInvoiceEmailWorker(f.options),'retry');
  assert.deepEqual(f.calls,['recover','claim','verify','queued']);
  assert.equal(f.submissions.length,0);
 }
});
test('ambiguous managed submission is held; duplicate intent prevents submission',async()=>{
 const f=fixture({ambiguous:true});
 assert.equal(await runInvoiceEmailWorker(f.options),'uncertain');
 assert.deepEqual(f.calls,['recover','claim','verify','intent','reserve','send','uncertain']);
 const restored=fixture({allowReserve:false});
 assert.equal(await runInvoiceEmailWorker(restored.options),'uncertain');
 assert.deepEqual(restored.calls,['recover','claim','verify','intent','reserve','uncertain']);
 assert.equal(restored.submissions.length,0);
});
test('missing retained-intent guard or dual transport selection pauses without claiming',async()=>{
 const f=fixture();
 assert.equal(await runInvoiceEmailWorker({...f.options,reserveDelivery:null}),'paused');
 assert.deepEqual(f.calls,[]);
 const transport={verify(){throw Error('SMTP forbidden');},sendMail(){throw Error('SMTP forbidden');},close(){f.calls.push('close');}};
 assert.equal(await runInvoiceEmailWorker({...f.options,transport}),'paused');
 assert.deepEqual(f.calls,['close']);
});
test('changed local owner revision, recipient or invalid PDF cannot reach send intent',async()=>{
 for(const modify of [f=>{f.job.owner_revision='wrong';},f=>{f.job.recipient='other@example.com';},f=>{f.options.render=async()=>Buffer.from('bad');}]){
  const f=fixture();modify(f);
  assert.equal(await runInvoiceEmailWorker(f.options),'retry');
  assert.deepEqual(f.calls,['recover','claim','queued']);
  assert.equal(f.submissions.length,0);
 }
});
test('payment, full refund, partial return and daily summary retain event identity and whitelist fields',async()=>{
 const f=fixture();
 for(const kind of ['customer-payment','invoice-refund','partial-sales-return']){
  const event={kind,id:'event-1',shopId:'shop-1',reference:'PAY-1',customerName:'Customer',date:'2026-12-09',amount:200,...(kind==='customer-payment'?{method:'Cash',balanceAfter:100}:kind==='partial-sales-return'?{invoiceNumber:'10010',receivableReduction:100}:{}),privateAccount:'secret'};
  const job={...f.job,invoice_id:kind+':'+event.id,snapshot:{schema:2,shopName:'ARS',event}};
  const mapped=await f.managed.prepare(job,()=>{throw Error('Unexpected rendering');});
  assert.equal(mapped.kind,kind);
  assert.equal(mapped.snapshot.event.id,event.id);
  assert.equal(Object.hasOwn(mapped.snapshot.event,'privateAccount'),false);
 }
 const digest={salesDay:'2026-12-08',observedDay:'2026-12-09',invoices:1,cancelled:0,grossInvoiceValue:500,lowStockCount:0,lowStock:[],cheques:[],backupHealth:'verified',lastVerifiedAt:null,privateKey:'secret'};
 const mapped=await f.managed.prepare({...f.job,invoice_id:dailyDigestSource('shop-1',digest.salesDay),snapshot:{schema:3,shopName:'ARS',digest}});
 assert.equal(mapped.kind,'daily-summary');
 assert.equal(mapped.snapshot.shopId,'shop-1');
 assert.equal(Object.hasOwn(mapped.snapshot.digest,'privateKey'),false);
});
