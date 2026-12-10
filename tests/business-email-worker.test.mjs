import test from 'node:test';
import assert from 'node:assert/strict';
import {runInvoiceEmailWorker} from '../backend/services/businessEmailWorker.mjs';
function fixture({offline=false,ambiguous=false}={}){
 const calls=[];
 const job={id:'j',attempt_id:'a',invoice_id:'tx',shop_id:'shop',recipient:'owner@example.com',snapshot:{schema:1,shopName:'ARS',invoice:{id:'tx',shopId:'shop',invoiceNumber:'10010',date:'2026-12-08',total:100}}};
 const db={async query(sql,args){if(sql.startsWith('WITH candidate')){calls.push('claim');return {rows:[job]};}if(sql.includes("SET state='sending'")){calls.push('intent');return {rowCount:1};}if(args?.length===4){calls.push(args[2]);return {rowCount:1};}calls.push('recover');return {rowCount:0};}};
 const transport={async verify(){calls.push('verify');if(offline)throw Error('offline');},async sendMail(mail){calls.push('send');assert.equal(mail.to,'owner@example.com');assert.equal(mail.attachments[0].contentType,'application/pdf');if(ambiguous)throw Error('disconnect');return {accepted:['owner@example.com']};},close(){calls.push('close');}};
 return {calls,options:{db,allowed:()=>true,transport,from:'sender@example.com',render:async()=>Buffer.from('%PDF')}};
}
test('send intent precedes SMTP and provider acceptance is recorded',async()=>{
 const {calls,options}=fixture();assert.equal(await runInvoiceEmailWorker(options),'accepted');assert.deepEqual(calls,['recover','claim','verify','intent','send','accepted','close']);
});
test('offline preflight retries without submitting',async()=>{
 const {calls,options}=fixture({offline:true});assert.equal(await runInvoiceEmailWorker(options),'retry');assert.deepEqual(calls,['recover','claim','verify','queued','close']);
});
test('ambiguous submission is never queued again',async()=>{
 const {calls,options}=fixture({ambiguous:true});assert.equal(await runInvoiceEmailWorker(options),'uncertain');assert.deepEqual(calls,['recover','claim','verify','intent','send','uncertain','close']);
});

test('paused delivery closes unused transport without querying or sending',async()=>{
 const {calls,options}=fixture();assert.equal(await runInvoiceEmailWorker({...options,allowed:()=>false}),'paused');assert.deepEqual(calls,['close']);
});

test('retained intent prevents a restored job from reaching SMTP',async()=>{
 const {calls,options}=fixture();
 assert.equal(await runInvoiceEmailWorker({...options,reserveDelivery:async()=>{calls.push('reserve');return false;}}),'uncertain');
 assert.deepEqual(calls,['recover','claim','verify','intent','reserve','uncertain','close']);
});

test('configured business sender is used for invoice copies and system sender for daily digest',async()=>{
 const {options}=fixture();
 const seen=[];
 options.from='ARS Distributors <billing@example.com>';options.systemFrom='RS Nextward <system@example.com>';
 options.transport.sendMail=async mail=>{seen.push(mail.from);return {accepted:['owner@example.com']};};
 assert.equal(await runInvoiceEmailWorker(options),'accepted');
 assert.deepEqual(seen,[options.from]);
 const digest={salesDay:'2026-12-08',observedDay:'2026-12-09',invoices:1,cancelled:0,grossInvoiceValue:100,lowStockCount:0,lowStock:[],cheques:[],backupHealth:'Not verified'};
 const {dailyDigestSource}=await import('../backend/services/businessEmailOutbox.mjs');
 const db={async query(sql,args){if(sql.startsWith('WITH candidate'))return {rows:[{id:'digest',attempt_id:'a',invoice_id:dailyDigestSource('shop',digest.salesDay),shop_id:'shop',recipient:'owner@example.com',snapshot:{schema:3,shopName:'ARS',digest}}]};return {rowCount:1};}};
 assert.equal(await runInvoiceEmailWorker({...options,db}),'accepted');
 assert.deepEqual(seen,[options.from,options.systemFrom]);
});
