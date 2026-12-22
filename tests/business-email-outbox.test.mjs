import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {enqueueInvoiceOwnerEmail,claimInvoiceEmail,beginInvoiceEmailSend,settleInvoiceEmail,recoverInterruptedEmailJobs} from '../backend/services/businessEmailOutbox.mjs';
const invoice={id:'tx-1',shopId:'shop-1',invoiceNumber:'10010',total:100};
function fixture(responses=[]){
 const calls=[];
 return {calls,db:{async query(sql,params){calls.push({sql,params});return responses.shift()||{rows:[],rowCount:0};}}};
}
test('no verified owner means no outbound job',async()=>{
 const {db,calls}=fixture();
 assert.equal(await enqueueInvoiceOwnerEmail(db,invoice,'ARS'),false);
 assert.equal(calls.length,1);
 assert.match(calls[0].sql,/o.enabled.*u.created_at=o.user_created_at.*u.email=o.email.*u.role='Super Admin'/);
});
test('invoice job binds the verified owner and immutable invoice snapshot',async()=>{
 const {db,calls}=fixture([{rows:[{email:'owner@example.com',revision:'revision'}]},{rows:[],rowCount:1}]);
 assert.equal(await enqueueInvoiceOwnerEmail(db,invoice,'ARS'),true);
 const q=calls[1];
 assert.match(q.sql,/ON CONFLICT DO NOTHING/);
 assert.deepEqual(q.params.slice(0,5),['invoice-owner:tx-1','tx-1','shop-1','revision','owner@example.com']);
 assert.deepEqual(JSON.parse(q.params[5]),{schema:1,invoice,shopName:'ARS'});
});
test('queue has explicit send intent, only pre-send retry, and uncertain crash handling',async()=>{
 const {db,calls}=fixture([{rows:[{id:'job',attempt_id:'attempt'}]},{rowCount:1},{rowCount:1},{rowCount:1}]);
 const job=await claimInvoiceEmail(db);
 assert.match(calls[0].sql,/j.state='queued'.*SKIP LOCKED/);
 assert.equal(await beginInvoiceEmailSend(db,job),true);
 assert.match(calls[1].sql,/j.state='preparing'/);
 assert.equal(await settleInvoiceEmail(db,job,'retry'),true);
 assert.deepEqual(calls[2].params,['job','attempt','queued','preparing']);
 assert.equal(await settleInvoiceEmail(db,job,'uncertain'),true);
 assert.deepEqual(calls[3].params,['job','attempt','uncertain','sending']);
 await recoverInterruptedEmailJobs(db);
 assert.match(calls[4].sql,/WHEN state='sending' THEN 'uncertain' ELSE 'queued'/);
});
test('both ordinary and quote conversion checkouts enqueue within their transaction',()=>{
 const db=readFileSync(new URL('../backend/db.ts',import.meta.url),'utf8');
 const start=db.indexOf('export const checkoutTransaction');
 const end=db.indexOf('atomic transaction for transaction refund',start);
 const checkout=db.slice(start,end);
 assert.ok(checkout.indexOf('if(queueOwnerEmail)')>checkout.indexOf('if(retireDraft)await retireDraft'));
 assert.ok(checkout.indexOf('if(queueOwnerEmail)')<checkout.lastIndexOf("await client.query('COMMIT')"));
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.equal((server.match(/\(client,invoice\)=>enqueueInvoiceOwnerEmail\(client,invoice,activeShopName\)/g)||[]).length,2);
});
test('checkout notification wrapper preserves owner ordering and restricts independent customer queuing',()=>{
 const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const block=source.split('function saleNotifications(')[1].split('const managedMailStagingSelected')[0];
 // Check the complete callback so an unavailable production installation
 // cannot fall through to TEST or enqueue a second customer notification.
 const body=block.slice(block.indexOf('=>{')+3,block.lastIndexOf('};'));
 const compact=code=>code.replace(/\s+/g,'');
 assert.equal(compact(body),compact(`
  await queueOwner(client,invoice);
  if(invoiceProfile){
   if(productionInvoicesReady())await queueProductionInvoiceAtSale(client,invoice,invoiceProfile.scope);
  }else if(invoiceTest()&&!customerEmailHeldStaging())await queueTestInvoiceAtSale(client,invoice);
 `));
 assert.equal((source.match(/saleNotifications\(\(client,invoice\)=>enqueueInvoiceOwnerEmail\(client,invoice,activeShopName\)\)/g)||[]).length,2);
});
