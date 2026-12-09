import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {hashInstallationCredential} from '../cloud/mail-relay/delivery-ledger.mjs';
import {handleManagedMail,renderManagedNotification} from '../cloud/mail-relay/worker.mjs';

const schema=readFileSync(new URL('../cloud/mail-relay/migrations/0001_delivery.sql',import.meta.url),'utf8');
const token='A'.repeat(43);
const payment={shopName:'ARS Distributors',event:{id:'payment-1',reference:'PAY-1',customerName:'<script>alert(1)</script>',date:'2026-12-09',amount:1000,method:'Cash'}};
async function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec(schema);
 const DB={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-1','owner@example.com',1,1,1,3);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-1','owner-1',1,await hashInstallationCredential(token),'notifications',Math.floor(Date.now()/1000)+600,0);
 const env={DB,MAIL_RELAY_MODE:'staging',MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test-secret',MAIL_SENDER:'notifications@example.com',MAIL_GLOBAL_DAILY_LIMIT:'10'};
 const calls=[];
 const fetchImpl=async(url,options)=>{calls.push(JSON.parse(options.body));return {status:201,json:async()=>({messageId:'test-id'})};};
 const request=(kind='customer-payment',payload=payment,credential=token)=>new Request('https://mail.example.com/v1/notifications/'+kind,{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(payload)});
 return {sql,env,calls,fetchImpl,request};
}
test('notification relay authenticates before sending and defaults to disabled',async()=>{
 const f=await fixture();
 try{
  assert.equal((await handleManagedMail(f.request(),{...f.env,MAIL_RELAY_MODE:'production'},f)).status,503);
  assert.equal((await handleManagedMail(f.request('customer-payment',payment,'B'.repeat(43)),f.env,f)).status,401);
  assert.equal((await handleManagedMail(f.request('owner-verification',{}),f.env,f)).status,404);
  assert.equal((await handleManagedMail(f.request('password-recovery',{}),f.env,f)).status,404);
  assert.equal((await handleManagedMail(f.request(),{...f.env,MAIL_RATE_LIMIT:{limit:async()=>({success:false})}},f)).status,429);
  assert.equal(f.calls.length,0);
 }finally{f.sql.close();}
});
test('relay renders approved template and reserves exactly once across repeated requests',async()=>{
 const f=await fixture();
 try{
  const responses=await Promise.all([handleManagedMail(f.request(),f.env,f),handleManagedMail(f.request(),f.env,f)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.calls[0].to,[{email:'owner@example.com'}]);
  assert.match(f.calls[0].htmlContent,/&lt;script&gt;/);
  assert.doesNotMatch(f.calls[0].htmlContent,/<script>/);
  assert.equal(f.sql.prepare('SELECT state FROM mail_delivery_ledger').get().state,'accepted');
 }finally{f.sql.close();}
});
test('rejects arbitrary recipient, content, retry identity and excessive request body',async()=>{
 const f=await fixture();
 try{
  for(const data of [{...payment,to:'other@example.com'},{...payment,eventId:'new-id'},{...payment,html:'<p>arbitrary</p>'},{...payment,event:{...payment.event,amount:-1}},{...payment,shopName:'x'.repeat(140000)}]){
   assert.equal((await handleManagedMail(f.request('customer-payment',data),f.env,f)).status,400);
  }
  assert.equal(f.calls.length,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_delivery_ledger').get().n,0);
 }finally{f.sql.close();}
});
test('lost provider response is held and never automatically submitted again',async()=>{
 const f=await fixture();let sends=0;
 try{
  const fetchImpl=async()=>{sends++;throw Error('private network error');};
  const first=await handleManagedMail(f.request(),f.env,{fetchImpl});
  assert.equal(first.status,202);assert.deepEqual(await first.json(),{state:'uncertain'});
  assert.equal((await handleManagedMail(f.request(),f.env,{fetchImpl})).status,409);
  assert.equal(sends,1);
  assert.equal(f.sql.prepare('SELECT state FROM mail_delivery_ledger').get().state,'uncertain');
 }finally{f.sql.close();}
});
test('invoice attachment filename and event identity are derived, not caller supplied',()=>{
 const data={shopName:'ARS',invoice:{id:'inv-1',invoiceNumber:'10010',customerName:'Example',date:'2026-12-09',paymentMethod:'Cash',total:200},attachment:{content:'JVBERi0xLjQKJSVFT0Y='}};
 const {eventId,rendered}=renderManagedNotification('invoice',data);
 assert.equal(eventId,'inv-1');assert.equal(rendered.attachment.name,'10010.pdf');
 assert.throws(()=>renderManagedNotification('invoice',{...data,attachment:{...data.attachment,url:'https://example.com'}}));
 assert.equal(renderManagedNotification('registration-welcome',{name:'Owner'}).eventId,'welcome');
});
