import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {businessEventEmail} from '../backend/services/businessEmail.mjs';
import {enqueueBusinessOwnerEvent} from '../backend/services/businessEmailOutbox.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('partial return email distinguishes receivable adjustment from cash refund',()=>{
 const event={kind:'partial-sales-return',id:'return-1',shopId:'shop-1',reference:'R1',customerName:'A & B',date:'2026-12-08',amount:500,invoiceNumber:'10010',receivableReduction:500};
 const mail=businessEventEmail(event);
 assert.match(mail.text,/Return value: LKR 500\.00/);
 assert.match(mail.text,/Receivable reduction: LKR 500\.00/);
 assert.match(mail.text,/not confirmation of a cash refund/);
 assert.throws(()=>businessEventEmail({...event,receivableReduction:501}));
});
test('return notification snapshot preserves amount and allocation but not evidence',async()=>{
 const calls=[];const client={async query(sql,args){calls.push({sql,args});return calls.length===1?{rows:[{email:'owner@example.com',revision:'r'}]}:{rowCount:1};}};
 const event={kind:'partial-sales-return',id:'r1',shopId:'shop-1',reference:'R1',date:'2026-12-08',amount:500,invoiceNumber:'10010',receivableReduction:500,evidence:'private'};
 assert.equal(await enqueueBusinessOwnerEvent(client,event,'ARS'),true);
 const snapshot=JSON.parse(calls[1].args[5]);
 assert.equal(snapshot.event.receivableReduction,500);
 assert.equal(snapshot.event.evidence,undefined);
 assert.equal(calls[1].args[1],'partial-sales-return:r1');
});
test('FIFO uses a single committed batch notification after allocating payments, not on replay',()=>{
 const src=read('backend/fifoCollections.ts');
 assert.equal((src.match(/await queuePaymentEmail\(/g)||[]).length,1);
 assert.ok(src.indexOf('await queuePaymentEmail(')>src.indexOf("INSERT INTO ars_fifo_collections"));
 assert.ok(src.indexOf('await queuePaymentEmail(')<src.lastIndexOf("await c.query('COMMIT')"));
 assert.match(src,/replayed:true/);
 assert.match(read('server.ts'),/postFifoCollection\(pool,scope.shopId,scope.recordedBy,req.body,\(client,event\)=>enqueueBusinessOwnerEvent/);
});
test('partial return integration is optional and follows all stock and ledger changes',()=>{
 const src=read('backend/salesReturns.ts');
 assert.ok(src.indexOf('await queueReturnEmail(')>src.indexOf('UPDATE sales_transactions SET payment_status'));
 assert.ok(src.indexOf('await queueReturnEmail(')<src.lastIndexOf("await c.query('COMMIT')"));
 assert.match(src,/replayed:true/);
});
