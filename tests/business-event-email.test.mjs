import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {businessEventEmail} from '../backend/services/businessEmail.mjs';
import {enqueueBusinessOwnerEvent} from '../backend/services/businessEmailOutbox.mjs';
import {runInvoiceEmailWorker} from '../backend/services/businessEmailWorker.mjs';
const payment={kind:'customer-payment',id:'cpay-1',shopId:'shop-1',reference:'cpay-1',customerName:'A & B',date:'2026-12-08',amount:500,method:'Cheque',invoiceNumber:'10010',balanceAfter:100,chequeNumber:'secret'};
test('payment and cancellation emails describe only committed event facts',()=>{
 const mail=businessEventEmail(payment);
 assert.match(mail.html,/A &amp; B/);assert.match(mail.text,/Amount received: LKR 500\.00/);
 assert.doesNotMatch(mail.text,/secret/);
 const refund=businessEventEmail({...payment,kind:'invoice-refund',reference:'10010'});
 assert.match(refund.text,/Original invoice value/);assert.match(refund.text,/not necessarily the amount of cash returned/);
 assert.doesNotMatch(refund.text,/Amount received/);
});
test('event source is namespaced, deduplicated and snapshots only allowed fields',async()=>{
 const calls=[];const client={async query(sql,args){calls.push({sql,args});return calls.length===1?{rows:[{email:'owner@example.com',revision:'r'}]}:{rowCount:1};}};
 assert.equal(await enqueueBusinessOwnerEvent(client,payment,'ARS'),true);
 assert.equal(calls[1].args[1],'customer-payment:cpay-1');
 assert.match(calls[1].sql,/ON CONFLICT DO NOTHING/);
 assert.equal(JSON.parse(calls[1].args[5]).event.chequeNumber,undefined);
});
test('event worker sends a summary without rendering a PDF',async()=>{
 const calls=[];
 const job={id:'j',attempt_id:'a',invoice_id:'customer-payment:cpay-1',shop_id:'shop-1',recipient:'owner@example.com',snapshot:{schema:2,shopName:'ARS',event:payment}};
 const db={async query(sql,args){if(sql.startsWith('WITH candidate'))return {rows:[job]};if(args?.length===4)calls.push(args[2]);return {rowCount:1};}};
 const transport={async verify(){},async sendMail(mail){assert.equal(mail.attachments,undefined);assert.match(mail.text,/Customer payment recorded/);return {accepted:['owner@example.com']};},close(){}};
 assert.equal(await runInvoiceEmailWorker({db,allowed:()=>true,transport,from:'sender@example.com',render:()=>{throw Error('Unexpected PDF');}}),'accepted');
 assert.deepEqual(calls,['accepted']);
});
test('payment and full refund notifications queue before the financial commit',()=>{
 const src=readFileSync(new URL('../backend/db.ts',import.meta.url),'utf8');
 assert.match(src,/await postFinancialJournal\(client,p.shopId,p.id,'CustomerCollection'\);\s+if\(customerEmailHeldStaging\(\)&&destinationAccountId\)await holdCustomerPaymentEmail\([^\n]+\s+if\(customerEmailHeldStaging\(\)&&chequeClearance\)await holdCustomerChequeEmail\([^\n]+\s+if\(customerEmailHeldStaging\(\)&&destinationAccountId[^\n]+await holdSettledCollection\([^\n]+\s+if\(queuePaymentEmail\)[^\n]+\s+await client.query\('COMMIT'\)/);
 // Both transaction owners must await the same refund and outbox work before committing.
 const normal=src.slice(src.indexOf('export const refundTransaction ='),src.indexOf('export const refundInTransaction ='));
 assert.match(normal,/await client.query\('BEGIN'\);\s+await refundInTransaction\(client,txId,shopId,reason,cashierName,cashierRole,refundFundsConfirmed,refundReviewFingerprint,queueRefundEmail\);\s+await client.query\('COMMIT'\)/);
 const shared=src.split('export const refundInTransaction =')[1].split('\n};')[0];
 assert.doesNotMatch(shared,/\b(?:COMMIT|ROLLBACK)\b['"]/);
 assert.match(shared,/await postSaleRefund\(client,shopId,txId,cashierName,reason,useWeightedCost\?\{originalCost:refundOriginalCost,rounding:refundRounding\}:undefined\);\s+if\(customerEmailHeldStaging\(\)&&tx\.customer_id\)\{\s+await holdCustomerCancellationEmail\(client,\{shopId,customerId:tx\.customer_id,invoiceId:txId\}\);\s+await holdCustomerRefundPaymentEmail\(client,\{shopId,customerId:tx\.customer_id,invoiceId:txId\}\);\s+\}\s+if\(queueRefundEmail\)await queueRefundEmail\(client,\{kind:'invoice-refund',id:txId,[^\n]+;\s*$/);
});

test('TEST cash refunds await the owner event and cleanup audit before committing',()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const cleanup=readFileSync(new URL('../backend/testRecordCleanup.mjs',import.meta.url),'utf8');
 const route=server.split("app.post('/api/admin/test-records/:operation'")[1].split('\n});')[0];
 const beforeCommit=route.split("await c.query('COMMIT')")[0];
 assert.ok(beforeCommit.length<route.length);
 assert.match(beforeCommit,/await applyTestRecord\(c,scope,req.body,account.name,retainInstalledCustomerConsentRevocation,\s+\([^)]*\)=>refundInTransaction\(client,id,shop,'TEST cleanup',actor,'Super Admin',\s+false,undefined,\(dbClient,event\)=>enqueueBusinessOwnerEvent\(dbClient,event,getActiveShopContext\(db,req\).activeShopName\)\)\);/);
 assert.match(cleanup,/if\(kind==='invoice'\)\{\s+await refund\(c,id,shopId,actor\);\s+\}[\s\S]*await c.query\(\x60INSERT INTO activity_logs/);
 assert.doesNotMatch(cleanup,/\bCOMMIT\b/);
});
