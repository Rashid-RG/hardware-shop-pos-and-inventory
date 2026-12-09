import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {hashInstallationCredential,authorizeMailInstallation,reserveMailDelivery,settleMailDelivery} from '../cloud/mail-relay/delivery-ledger.mjs';
import {deliverRecoveryCode} from '../cloud/mail-relay/recovery-delivery.mjs';
import {handleManagedMail} from '../cloud/mail-relay/worker.mjs';
import {createManagedMailClient} from '../scripts/managed-mail-client.mjs';
const sqlFile=name=>readFileSync(new URL('../cloud/mail-relay/migrations/'+name,import.meta.url),'utf8');
async function fixture({ownerLimit=10,globalLimit=10,migrate=true}={}){
 const sql=new DatabaseSync(':memory:');
 sql.exec(sqlFile('0001_delivery.sql'));
 sql.exec(sqlFile('0002_verification.sql'));
 sql.exec(sqlFile('0003_enrollment.sql'));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 const token=randomBytes(32).toString('base64url'),verification=randomBytes(32).toString('base64url');
 const now=Math.floor(Date.now()/1000);
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner','owner@example.com',1,1,1,ownerLimit);
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('unverified','other@example.com',1,1,0,10);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device','owner',1,await hashInstallationCredential(token),'notifications',now+3600,0);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('verify-device','unverified',1,await hashInstallationCredential(verification),'verification',now+3600,0);
 const apply=()=>sql.exec('BEGIN;'+sqlFile('0004_password_recovery_delivery.sql')+'COMMIT;');
 if(migrate)apply();
 const calls=[],body={challengeId:randomUUID(),code:'123456'};
 const send=(overrides={})=>deliverRecoveryCode({db,token,body,apiKey:'fixture',sender:'mail@example.com',globalDailyLimit:globalLimit,fetchImpl:async(_,opts)=>{calls.push(JSON.parse(opts.body));return {status:201,json:async()=>({messageId:'fixture'})};},...overrides});
 return {sql,db,token,verification,body,calls,send,apply};
}
test('migration retains prior reservations and replay protection',async()=>{
 const f=await fixture({migrate:false});try{
  const auth=await authorizeMailInstallation(f.db,f.token,'invoice');
  const reservation=await reserveMailDelivery(f.db,auth,'old-invoice',10);
  assert.ok(reservation);assert.equal(await settleMailDelivery(f.db,reservation,'uncertain'),true);
  const before=f.sql.prepare('SELECT * FROM mail_delivery_ledger').all();
  f.apply();
  assert.deepEqual(f.sql.prepare('SELECT * FROM mail_delivery_ledger').all(),before);
  assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(await reserveMailDelivery(f.db,auth,'old-invoice',10),null);
 }finally{f.sql.close();}
});
test('one verified owner-bound submission, without persisting or returning the code',async()=>{
 const f=await fixture();try{
  const result=await f.send();
  assert.deepEqual(result,{state:'accepted'});
  assert.deepEqual(f.calls[0].to,[{email:'owner@example.com'}]);
  assert.match(f.calls[0].textContent,/123456/);
  const rows=f.sql.prepare('SELECT * FROM mail_delivery_ledger').all();
  assert.equal(rows.length,1);assert.equal(rows[0].kind,'password-recovery');
  assert.equal(rows[0].state,'accepted');
  assert.deepEqual(Object.keys(rows[0]).sort(),['attempt_id','event_key','installation_id','kind','owner_id','owner_revision','quota_day','reserved_at','settled_at','state'].sort());
  assert.equal(await authorizeMailInstallation(f.db,f.token,'password-recovery'),null);
 }finally{f.sql.close();}
});
test('wrong scope, revoked and expired credentials, arbitrary fields and malformed codes fail closed',async()=>{
 const f=await fixture();try{
  assert.equal((await f.send({token:f.verification})).state,'unauthorized');
  assert.equal((await f.send({token:randomBytes(32).toString('base64url')})).state,'unauthorized');
  for(const body of [{...f.body,to:'other@example.com'},{...f.body,password:'bad'},{...f.body,code:'12345'},{...f.body,challengeId:'invalid'}])assert.equal((await f.send({body})).state,'not-submitted');
  f.sql.prepare('UPDATE mail_installations SET revoked=1 WHERE installation_id=?').run('device');
  assert.equal((await f.send()).state,'unauthorized');
  f.sql.prepare('UPDATE mail_installations SET revoked=0,expires_at=1 WHERE installation_id=?').run('device');
  assert.equal((await f.send()).state,'unauthorized');
  assert.equal(f.calls.length,0);
 }finally{f.sql.close();}
});
test('concurrent challenges, durable cooldown, and lost provider response do not resend',async()=>{
 const f=await fixture();try{
  const failure=async()=>{f.calls.push('lost');throw Error('lost response');};
  const secondBody={...f.body,challengeId:randomUUID()};
  const results=await Promise.all([f.send({fetchImpl:failure}),f.send({body:secondBody,fetchImpl:failure})]);
  const winner=results[0].state==='uncertain'?f.body:secondBody;
  assert.deepEqual(results.map(x=>x.state).sort(),['held-for-review','uncertain']);
  assert.equal(f.calls.length,1);
  assert.equal((await f.send()).state,'held-for-review');
  f.sql.prepare('UPDATE mail_delivery_ledger SET reserved_at=reserved_at-301').run();
  const rows=f.sql.prepare('SELECT event_key FROM mail_delivery_ledger').all();
  assert.equal(rows.length,1);
  assert.equal((await f.send({body:winner})).state,'held-for-review');
  assert.equal(f.calls.length,1);
  // A different challenge is permitted only after the cooldown.
  assert.equal((await f.send({body:{...f.body,challengeId:randomUUID()}})).state,'accepted');
  assert.equal(f.calls.length,2);
 }finally{f.sql.close();}
});
test('recovery and invoice delivery share owner and global quotas in both directions',async()=>{
 for(const limits of [{ownerLimit:1},{globalLimit:1}]){
  const first=await fixture(limits);try{
   const auth=await authorizeMailInstallation(first.db,first.token,'invoice');
   assert.ok(await reserveMailDelivery(first.db,auth,'invoice',limits.globalLimit||10));
   assert.equal((await first.send()).state,'held-for-review');assert.equal(first.calls.length,0);
  }finally{first.sql.close();}
  const second=await fixture(limits);try{
   assert.equal((await second.send()).state,'accepted');
   const auth=await authorizeMailInstallation(second.db,second.token,'invoice');
   assert.equal(await reserveMailDelivery(second.db,auth,'invoice',limits.globalLimit||10),null);
  }finally{second.sql.close();}
 }
});

function recoveryHttpFixture(f){
 const env={DB:f.db,MAIL_RELAY_MODE:'staging',MAIL_RECOVERY_DELIVERY_ENABLED:'true',MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'fixture',MAIL_SENDER:'mail@example.com',MAIL_GLOBAL_DAILY_LIMIT:'10'};
 const provider=async(_,opts)=>{f.calls.push(JSON.parse(opts.body));return {status:201,json:async()=>({messageId:'fixture'})};};
 const origin='https://mail.example.com';
 const request=(body=f.body,token=f.token,route='/v1/recovery/deliver',method='POST')=>new Request(origin+route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
 const handle=(req,overrides={})=>handleManagedMail(req,{...env,...overrides},{fetchImpl:provider});
 return {origin,env,request,handle,provider};
}
test('recovery HTTP route is separately gated and accepts only owner-bound requests',async()=>{
 const f=await fixture();try{
  const h=recoveryHttpFixture(f);
  assert.equal((await h.handle(h.request(),{MAIL_RECOVERY_DELIVERY_ENABLED:undefined})).status,503);
  assert.equal((await h.handle(h.request(),{MAIL_RELAY_MODE:'production'})).status,503);
  assert.equal((await h.handle(h.request(f.body,f.verification))).status,401);
  assert.equal((await h.handle(h.request(f.body,f.token,'/v1/recovery/deliver','GET'))).status,405);
  assert.equal((await h.handle(h.request({...f.body,email:'other@example.com'}))).status,400);
  assert.equal((await h.handle(h.request({...f.body,code:'x'.repeat(5000)}))).status,400);
  assert.equal((await h.handle(h.request(),{MAIL_RATE_LIMIT:{limit:async()=>({success:false})}})).status,429);
  assert.equal((await h.handle(h.request(f.body,f.token,'/v1/notifications/password-recovery'))).status,404);
  assert.equal(f.calls.length,0);
  const r=await h.handle(h.request());
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{state:'accepted'});
  assert.deepEqual(f.calls[0].to,[{email:'owner@example.com'}]);
  assert.equal((await h.handle(h.request())).status,409);
  assert.equal(f.calls.length,1);
 }finally{f.sql.close();}
});
test('desktop recovery client uses exact protected identity, rechecks admission and never retries ambiguous delivery',async()=>{
 const f=await fixture();try{
  const h=recoveryHttpFixture(f),id=randomUUID();
  const record={schema:1,kind:'mailnext',id,origin:h.origin,ownerId:'owner',email:'owner@example.com',installationId:'device',token:f.token,challengeId:id};
  const store={read:async name=>{assert.equal(name,'mailnext-'+id);return record;},write:async()=>{assert.fail('Recovery must not write credentials');}};
  const requests=[];
  const fetcher=async(url,options)=>{
   const headers=new Headers(options.headers);headers.set('CF-Connecting-IP','192.0.2.1');
   requests.push(new URL(url).pathname);
   const req=new Request(url,{method:options.method,headers,body:options.body});
   const res=await h.handle(req);
   if(new URL(url).pathname==='/v1/recovery/deliver')throw Error('Lost response after provider submission');
   return res;
  };
  const client=createManagedMailClient({origin:h.origin,store,fetcher,renewalEnabled:true});
  const args={credentialId:id,expectedEmail:record.email,expectedOwnerId:record.ownerId,expectedInstallationId:record.installationId,...f.body,stillCurrent:async()=>true};
  assert.equal((await client.deliverRecovery({...args,expectedOwnerId:'different'})).state,'not-submitted');
  assert.equal((await client.deliverRecovery({...args,expectedEmail:'other@example.com'})).state,'not-submitted');
  assert.equal(requests.length,0);
  let checks=0;
  assert.equal((await client.deliverRecovery({...args,stillCurrent:async()=>++checks===1})).state,'not-submitted');
  assert.deepEqual(requests,['/v1/installation/status']);
  assert.equal(f.calls.length,0);
  assert.equal((await client.deliverRecovery(args)).state,'held-for-review');
  assert.equal(f.calls.length,1);
  assert.deepEqual(requests,['/v1/installation/status','/v1/installation/status','/v1/recovery/deliver']);
  assert.equal(requests.filter(p=>p.includes('/renew')).length,0);
 }finally{f.sql.close();}
});
