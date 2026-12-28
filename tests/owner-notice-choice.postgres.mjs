// No running ARS database, real email or network provider is used.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {noticeChoice,saveNoticeChoice} from '../backend/services/ownerNoticeChoice.mjs';
import {initBusinessEmailOutbox,enqueueInvoiceOwnerEmail,claimInvoiceEmail,beginInvoiceEmailSend} from '../backend/services/businessEmailOutbox.mjs';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Linux');
assert.equal(process.env.ARS_REPLACEMENT_DRILL,'disposable-only');
const schema='notice_'+randomUUID().replaceAll('-','');
const c=new pg.Client({host:'127.0.0.1',port:55439,database:'hardware_pos_ci',user:'postgres',password:'ci-cloud-cutover-only',ssl:false,statement_timeout:5000});
const query=(...args)=>c.query(...args);
const db={query,connect:async()=>({query,release(){}})};
const revision=randomUUID(),email='fixture@example.com';
const status=()=>noticeChoice(db,revision,email);
const toggle=enabled=>saveNoticeChoice(db,{revision,email,enabled,stillCurrent:async()=>true});
const queue=id=>enqueueInvoiceOwnerEmail(db,{id,shopId:'sample',invoiceNumber:id},'Sample');
await c.connect();
let created=false;
try{
 await query('CREATE SCHEMA '+schema);
 created=true;
 await query('SET search_path TO '+schema);
 await initBusinessEmailOutbox(db);
 await query('CREATE TABLE users(id text,created_at timestamptz,email text,role text)');
 await query("INSERT INTO users VALUES('admin',clock_timestamp(),$1,'Super Admin')",[email]);
 await query("INSERT INTO ars_business_email_owner SELECT 'owner',id,created_at,email,now(),true,$1,'managed' FROM users",[revision]);
 for(let i=0;i<6;i++)assert.equal(await queue('old-'+i),true);
 await query("UPDATE ars_business_email_outbox SET created_at=NOW()+INTERVAL '1 day' WHERE invoice_id='old-2'");
 assert.equal((await status()).enabled,false);
 await toggle(true);
 const choice=await status();
 assert.equal(choice.held,6);
 assert.equal(await claimInvoiceEmail(db,choice.epoch),null);
 await queue('eligible');
 const job=await claimInvoiceEmail(db,choice.epoch);
 assert.equal(job.invoice_id,'eligible');
 await toggle(false);
 assert.equal(await beginInvoiceEmailSend(db,job,choice.epoch),false);
 await queue('paused');
 await toggle(true);
 await queue('new');
 const newer=await status();
 assert.notEqual(newer.epoch,choice.epoch);
 assert.equal(await claimInvoiceEmail(db,choice.epoch),null);
 const accepted=await claimInvoiceEmail(db,newer.epoch);
 assert.equal(accepted.invoice_id,'new');
 assert.equal(await beginInvoiceEmailSend(db,accepted,newer.epoch),true);
 assert.equal((await query("SELECT COUNT(*)::int n FROM ars_business_email_outbox WHERE invoice_id LIKE 'old-%' AND state='queued' AND attempts=0")).rows[0].n,6);
 await queue('replacement');
 await query("UPDATE ars_owner_notice_choice SET cluster_id='different'");
 assert.equal((await status()).enabled,false);
 assert.equal(await claimInvoiceEmail(db,newer.epoch),null);
 console.log('Six older records retained. Only fresh consent on the active database permits new events.');
}finally{
 try{if(created)await query('DROP SCHEMA '+schema+' CASCADE');}finally{await c.end();}
}
