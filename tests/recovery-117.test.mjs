import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {watchApiWrites,setDesktopWritesPaused} from '../src/utils/pendingWrites.mjs';
import {resolvePreparedInvoice} from '../backend/invoiceDraftStore.mjs';
import {checkCheckoutOutcome} from '../src/utils/checkoutOutcome.mjs';
const id=randomUUID(),next=randomUUID();
const body=JSON.stringify({recoveryVersion:1,requestId:id,draftRevision:id});
const draft={schema:1,lines:[{productId:'p',discount:0,quantity:2}],paymentMethod:'Cash',discountMode:'amount',discountInput:'0'};
const scope={ownerId:'account',ownerCreatedAt:'time',shopId:'shop'};
const row={revision:id,payload:draft,checkout_revision:id,updated_at:'now'};
test('server and imported business operations use one transaction fence and commit journal',()=>{
 const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
 const server=read('server.ts'),db=read('backend/db.ts');
 const shared=server.match(/import \{([^{}]+)\} from '\.\/backend\/db';/)?.[1].split(',').map(s=>s.trim());
 for(const item of ['pool','checkoutTransaction','refundTransaction','updateProductWithAudit','receivePurchaseOrder','addCustomerCreditPayment','insertSupplierPayment']){
  assert.ok(shared?.includes(item),item);
 }
 assert.doesNotMatch(server,/\b(?:let|const|var) pool\s*=/);
 assert.match(db,/export const pool = new Pool/);
 assert.match(server,/installTransactionFence\(pool,[^;]+beginDesktopActivity,[^;]+desktopCommitEvidence\?\.prepare/);
 assert.equal(db.match(/new Pool\(/g)?.length,1);
});
test('every registered business write pauses synchronously before transport and resumes without replay',async()=>{
 let calls=0,paused=0;
 const target=Object.assign(new EventTarget(),{location:new URL('http://127.0.0.1:3000'),fetch:async()=>{calls++;return Response.json({ok:true});}});
 target.addEventListener('ars-writes-paused',()=>paused++);
 const watcher=watchApiWrites(target);
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const routes=[...source.matchAll(/app\.(post|put|patch|delete)\(\s*['"]([/]api[/][^'"]+)['"]/gi)];
 assert.ok(routes.length>100);
 for(let i=0;i<2;i++){
  setDesktopWritesPaused(target,true);setDesktopWritesPaused(target,true);
  for(const [,method,path] of routes){
   const result=await target.fetch(path,{method});
   assert.equal(result.status,503,path);
   assert.equal((await result.json()).code,'DATABASE_CONNECTION_CHECKING');
  }
  assert.equal((await target.fetch(new Request(target.location.origin+'/api/transactions',{method:'POST'}))).status,503);
  assert.equal(calls,i*2);assert.equal(watcher.busy(),false);
  await target.fetch('/api/ready');
  setDesktopWritesPaused(target,false);
  assert.equal(calls,i*2+1);
  await target.fetch('/api/products',{method:'POST'});
 }
 assert.equal(calls,4);assert.equal(paused,2);watcher.dispose();
});
for(const scenario of ['absent','in progress','other','posted','malformed','repeat','changed']){
 test('durable draft retirement guarded against '+scenario,async()=>{
  let writes=0;
  const saved={...row,revision:scenario==='repeat'?next:id};
  const client={query:async(sql,args)=>{
   if(sql.startsWith('SELECT pg_try')){assert.equal(args[0],'tx-'+id);return {rows:[{held:scenario!=='in progress'}]};}
   if(sql.includes('NOT EXISTS')){assert.equal(args[0],'tx-'+id);return {rows:[{absent:scenario!=='posted'}]};}
   assert.deepEqual(args.slice(0,4),[...Object.values(scope),id]);
   if(sql.includes('FOR UPDATE'))return {rows:scenario==='other'?[]:[saved]};
   assert.match(sql,/UPDATE .*revision=\$4 AND checkout_revision=\$4/);
   writes++;
   return {rows:scenario==='changed'?[]:[{...saved,revision:scenario==='malformed'?id:args[4]}]};
  }};
  if(['changed','malformed'].includes(scenario))return assert.rejects(resolvePreparedInvoice(client,scope,id));
  const result=await resolvePreparedInvoice(client,scope,id);
  assert.equal(writes,scenario==='absent'?1:0);
  if(['absent','repeat'].includes(scenario)){
   assert.equal(result.state,'not-saved');assert.equal(result.checkoutRevision,id);
   assert.notEqual(result.revision,id);assert.deepEqual(result.draft,draft);
  }else assert.ok(['checking','unconfirmed'].includes(result.state));
 });
}
test('a stale, absent or malformed reply never releases checkout and there is no sale replay',async()=>{
 for(const scenario of ['rotated','same','different','timeout','unauthorized','unavailable','legacy','aborted']){
  const controller=new AbortController(),calls=[];
  const result=await checkCheckoutOutcome(scenario==='legacy'?JSON.stringify({requestId:id}):body,async(url,init)=>{
   calls.push(url);
   if(url.endsWith('checkout-outcome')){
    assert.equal(init.method,'GET');
    if(scenario==='timeout')throw Error('timeout');
    return Response.json({state:'unconfirmed'},{status:scenario==='unauthorized'?403:200});
   }
   assert.equal(url,'/api/invoice-draft/resolve');
   assert.deepEqual(JSON.parse(init.body),{requestId:id});
   if(scenario==='aborted')controller.abort();
   return Response.json({state:'not-saved',revision:scenario==='same'?id:next,checkoutRevision:scenario==='different'?next:id,draft},{status:scenario==='unavailable'?503:200});
  },controller.signal);
  assert.equal(calls.length,['unauthorized','timeout','legacy'].includes(scenario)?1:2);
  if(scenario==='rotated')assert.equal(result.revision,next);
  else assert.equal(result,null);
 }
});
import {createHash} from 'node:crypto';
import {inspectCheckoutDisposition} from '../scripts/windows-desktop-restart-protection.mjs';
test('stopped checkout requires exactly one complete, scoped result and refuses conflicting records',async()=>{
 const actor='case@example.invalid',shop_id='shop',fingerprint='d'.repeat(64);
 const proof={id,fingerprint,scopeDigest:createHash('sha256').update(JSON.stringify([shop_id,actor])).digest('hex')};
 const receipt={actor,shop_id,fingerprint,xid:'345'},sale={shop_id,invoice_number:'A1',status:'Completed',refunded_at:null};
 const time=new Date(),draft={shop_id,revision:id,email:actor,created_at:time,owner_created_at:time.toISOString()};
 const inspect=(r,s,d)=>inspectCheckoutDisposition({query:async(sql,args)=>{
  assert.match(sql,/^SELECT /);assert.equal(args[0],sql.includes('drafts')?id:'tx-'+id);
  return {rows:sql.includes('ars_invoice_requests')?r:sql.includes('sales_transactions')?s:d};
 }},proof);
 assert.deepEqual(await inspect([receipt],[sale],[]),{state:'posted',xid:'345'});
 assert.deepEqual(await inspect([],[],[draft]),{state:'draft'});
 for(const args of [[[],[],[]],[[receipt],[],[]],[[],[sale],[]],[[receipt],[sale],[draft]],[[{...receipt,fingerprint:'x'}],[sale],[]],[[receipt],[{...sale,shop_id:'b'}],[]],[[],[],[{...draft,email:'x'}]],[[],[],[{...draft,owner_created_at:'old'}]]])await assert.rejects(inspect(...args));
});
import {readDraftMutation} from '../src/utils/checkoutOutcome.mjs';
test('closing the invoice UI never aborts a dispatched draft operation or creates a second request',async()=>{
 const controller=new AbortController();
 let finish,calls=0;
 const target=Object.assign(new EventTarget(),{location:new URL('http://127.0.0.1:3000/'),fetch:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}});
 const watcher=watchApiWrites(target);
 const posted=target.fetch('/api/invoice-draft',{method:'PUT'});
 const read=readDraftMutation(posted,controller.signal);
 controller.abort();
 await assert.rejects(read,/no longer current/);
 assert.equal(watcher.busy(),true);
 finish(Response.json({state:'saved'}));await posted;
 assert.equal(watcher.busy(),false);assert.equal(calls,1);watcher.dispose();
});

import {EventEmitter} from 'node:events';
import {bindAdmittedDesktopResponse,createMutationAdmissionTracker} from '../scripts/mutation-admission-evidence.mjs';
test('dropped checkout stays busy until the handler verifies its committed invoice and shop',async()=>{
 for(const scenario of ['success','wrong invoice','other shop','unknown','late','uncertain','other route']){
  const tracker=createMutationAdmissionTracker(),events=[];
  const r=Object.assign(new EventEmitter(),{statusCode:200,writableFinished:false,req:{method:'POST',route:{path:scenario==='other route'?'/api/payments':'/api/transactions'}}});
  tracker.queued(r);tracker.admitted(r);
  bindAdmittedDesktopResponse(r,tracker,()=>ok=>events.push(ok));
  if(scenario==='other route'){
   assert.throws(()=>tracker.trackCheckout(r,id,'shop'));
   r.emit('close');assert.deepEqual(events,[false]);continue;
  }
  const finish=tracker.trackCheckout(r,id,'shop');
  const sale={id:'tx-'+(scenario==='wrong invoice'?next:id),shopId:scenario==='other shop'?'another':'shop',status:'Completed',invoiceNumber:'TEST'};
  if(scenario==='late')finish(sale);
  if(scenario==='uncertain')tracker.uncertain(r);
  r.emit('close');
  tracker.onInterruptedResponse(r,ok=>events.push(ok));
  assert.deepEqual(events,[]);
  finish(scenario==='unknown'?undefined:sale);
  await Promise.resolve();
  const accepted=['success','late'].includes(scenario);
  assert.deepEqual(events,[accepted,accepted]);
 }
});
