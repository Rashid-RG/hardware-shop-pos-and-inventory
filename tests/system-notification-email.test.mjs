import test from 'node:test';
import assert from 'node:assert/strict';
import {observedSystemEvents,systemEventSource,systemScope} from '../backend/services/systemNotificationEvents.mjs';
import {systemNotificationEmail} from '../backend/services/businessEmail.mjs';
import {enqueueSystemNotification} from '../backend/services/businessEmailOutbox.mjs';
import {runInvoiceEmailWorker} from '../backend/services/businessEmailWorker.mjs';
const day='2026-12-10',stamp='2026-12-10T01:00:00Z';
test('only confirmed or explicitly failed observations generate bounded alerts',()=>{
 const events=observedSystemEvents({day,local:{day,phase:'verified',includesUploads:true,verifiedAt:stamp},cloudScheduled:true,cloud:{health:'verified',lockPresent:false,verificationOverdue:false,lastVerifiedAt:stamp},update:{state:'available',version:'1.0.13',checking:false,checkedAt:stamp},download:{phase:'build-failed',version:'1.0.13'}});
 assert.deepEqual(events.map(x=>x.kind),['local-backup-verified','cloud-backup-verified','update-available','update-build-failed']);
 assert.deepEqual(observedSystemEvents({day,local:{day,phase:'verified',includesUploads:false,verifiedAt:stamp},cloudScheduled:false,cloud:{health:'upload-failed'},update:{state:'available',checking:true,version:'1.0.13',checkedAt:stamp}}),[]);
 assert.deepEqual(observedSystemEvents({day,cloudScheduled:true,cloud:{health:'upload-failed',lockPresent:true}}),[]);
 assert.equal(systemEventSource(events[2]),systemEventSource({...events[2],day:'2026-12-11'}));
 assert.throws(()=>systemEventSource({...events[0],password:'secret'}));
});
test('system notifications contain both brands, no arbitrary diagnostic and no restore claims',()=>{
 const mail=systemNotificationEmail({kind:'cloud-backup-verified',day});
 assert.match(mail.subject,/RS Nextward/);
 assert.match(mail.text,/not proof of a successful restore/);
 assert.match(mail.html,/alt="ARS logo"/);
 assert.match(mail.html,/alt="RS Nextward"/);
 assert.match(mail.text,/Please do not reply/);
});
test('enqueue uses exact SMTP owner binding and stable source keys',async()=>{
 const calls=[],db={async query(sql,args){calls.push({sql,args});return sql.startsWith('SELECT')?{rows:[{revision:'r',email:'owner@example.com'}]}:{rowCount:1};}};
 const event={kind:'local-backup-failed',day};
 assert.equal(await enqueueSystemNotification(db,event),true);
 assert.match(calls[0].sql,/u.created_at=o.user_created_at/);
 assert.match(calls[0].sql,/o.transport='smtp'/);
 assert.match(calls[1].sql,/ON CONFLICT DO NOTHING/);
 assert.equal(calls[1].args[2],systemScope);
 assert.equal(JSON.parse(calls[1].args[5]).schema,5);
});
test('worker sends a valid system event using system sender, never a business sender',async()=>{
 const event={kind:'password-recovery-completed',day},source=systemEventSource(event),job={id:'system-owner:'+source,attempt_id:'a',invoice_id:source,shop_id:systemScope,recipient:'owner@example.com',snapshot:{schema:5,event}};
 const db={async query(sql){return sql.startsWith('WITH candidate')?{rows:[job]}:{rowCount:1};}};
 let sent=0;
 const transport={async verify(){},async sendMail(mail){sent++;assert.equal(mail.from,'system@example.com');assert.equal(mail.to,job.recipient);assert.equal(mail.attachments,undefined);return {accepted:[job.recipient]};},close(){}};
 const options={db,allowed:()=>true,transport,from:'business@example.com',systemFrom:'system@example.com',reserveDelivery:async()=>true,render:()=>{throw Error('No PDF expected');}};
 assert.equal(await runInvoiceEmailWorker(options),'accepted');
 job.snapshot.event={...event,password:'secret'};
 assert.equal(await runInvoiceEmailWorker(options),'blocked');
 assert.equal(sent,1);
});
