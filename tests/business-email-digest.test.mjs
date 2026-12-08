import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyBusinessDigestEmail} from '../backend/services/businessEmail.mjs';
import {dailyDigestSource} from '../backend/services/businessEmailOutbox.mjs';
import {queueDailyBusinessDigests} from '../backend/services/businessEmailDigest.mjs';
const digest={salesDay:'2026-12-07',observedDay:'2026-12-08',invoices:10,cancelled:1,grossInvoiceValue:1000,lowStockCount:1,lowStock:[{name:'A & B',sku:'X',quantity:0,reorderLevel:4}],cheques:[{direction:'Incoming',timing:'Overdue',count:1,amount:500}],backupHealth:'upload-failed',lastVerifiedAt:null};
test('digest is explicit about gross invoice value and unverified cloud backup',()=>{
 const mail=dailyBusinessDigestEmail(digest);
 assert.match(mail.text,/not net revenue, profit or cash received/);
 assert.match(mail.text,/upload-failed/);
 assert.match(mail.text,/Not recorded/);
 assert.match(mail.html,/A &amp; B/);
});
test('daily source includes branch and previous calendar day',()=>{
 assert.equal(dailyDigestSource('a','2026-12-07'),dailyDigestSource('a','2026-12-07'));
 assert.notEqual(dailyDigestSource('a','2026-12-07'),dailyDigestSource('b','2026-12-07'));
 assert.notEqual(dailyDigestSource('a','2026-12-07'),dailyDigestSource('a','2026-12-08'));
});
test('duplicate or absent owner skips scans and does not queue mail',async()=>{
 const calls=[];const c={async query(sql,args){calls.push({sql,args});return sql.includes('AS yesterday')?{rows:[{today:'2026-12-08',yesterday:'2026-12-07'}]}:{rowCount:0};},release(){}};
 await queueDailyBusinessDigests({connect:async()=>c},[{id:'a',name:'ARS'}],{health:'never-run'},()=>true);
 assert.equal(calls.length,4);assert.equal(calls[2].args[0],dailyDigestSource('a','2026-12-07'));assert.equal(calls[3].sql,'COMMIT');
});
