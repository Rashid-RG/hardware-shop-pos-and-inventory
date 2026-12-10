import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {hashInstallationCredential} from '../cloud/mail-relay/delivery-ledger.mjs';
import {requestCustomerVerification,confirmCustomerVerification} from '../cloud/mail-relay/customer-verification.mjs';
import {handleManagedMail} from '../cloud/mail-relay/worker.mjs';
import {revokeCustomerConsent,customerConsentKey} from '../cloud/mail-relay/customer-revocation.mjs';
const token='A'.repeat(43),secret='C'.repeat(43),revision='12345678-1234-4123-8123-123456789abc';
const body={shopId:'shop-1',customerId:'customer-1',preferenceRevision:revision};
async function fixture(limit=5){
 const sql=new DatabaseSync(':memory:');
 for(const name of ['0001_delivery.sql','0004_password_recovery_delivery.sql','0006_supplier_notifications.sql','0007_customer_verification.sql','0009_customer_revocations.sql'])sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/'+name,import.meta.url),'utf8'));
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-1','owner@example.com',1,1,1,limit);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-1','owner-1',1,await hashInstallationCredential(token),'notifications',Math.floor(Date.now()/1000)+3600,0);
 sql.prepare('INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled) VALUES(?,?,?,?,?,?,1)').run('owner-1',1,body.shopId,body.customerId,revision,'customer@example.com');
 const db={prepare(q){return {bind(...args){return {async first(){return sql.prepare(q).get(...args);}};}};}};
 const sends=[];const fetchImpl=async(url,options)=>{sends.push(JSON.parse(options.body));return {status:201,json:async()=>({messageId:'test-id'})};};
 return {sql,db,sends,args:{db,token,body,secret,apiKey:'test',sender:'sender@example.com',globalDailyLimit:10,fetchImpl},code:()=>sends.at(-1).textContent.match(/Verification code: (\d{6})/)[1]};
}
test('trusted approval receives one OTP, no recipient override, and one confirmation',async()=>{
 const f=await fixture();try{
  assert.equal((await requestCustomerVerification({...f.args,body:{...body,email:'other@example.com'}})).state,'not-submitted');
  assert.equal((await requestCustomerVerification({...f.args,body:{...body,customerId:'other'}})).state,'held-for-review');
  const result=await requestCustomerVerification(f.args);
  assert.equal(result.state,'accepted');assert.equal(Object.hasOwn(result,'code'),false);assert.deepEqual(f.sends[0].to,[{email:'customer@example.com'}]);
  assert.equal(f.sql.prepare('SELECT length(digest) AS n FROM mail_customer_approvals').get().n,64);
  assert.equal((await requestCustomerVerification(f.args)).state,'held-for-review');
  const confirm={...f.args,body:{...body,challengeId:result.challengeId,code:f.code()}};
  assert.equal((await confirmCustomerVerification(confirm)).state,'verified');
  assert.equal((await confirmCustomerVerification(confirm)).state,'not-confirmed');
  assert.equal(f.sql.prepare('SELECT digest FROM mail_customer_approvals').get().digest,null);
  assert.equal(f.sql.prepare('SELECT kind FROM mail_delivery_ledger').get().kind,'customer-mailbox-verification');
 }finally{f.sql.close();}
});
test('five attempts, expiry, withdrawn approval and revision changes fail closed',async()=>{
 for(const mode of ['attempts','expired','withdrawn','revision']){
  const f=await fixture();try{
   const r=await requestCustomerVerification(f.args),code=f.code(),confirm={...f.args,body:{...body,challengeId:r.challengeId,code}};
   if(mode==='attempts')for(let i=0;i<5;i++)assert.equal((await confirmCustomerVerification({...confirm,body:{...confirm.body,code:code==='000000'?'111111':'000000'}})).state,'not-confirmed');
   if(mode==='expired')f.sql.exec('UPDATE mail_customer_approvals SET expires_at=0');
   if(mode==='withdrawn')f.sql.exec('UPDATE mail_customer_approvals SET enabled=0');
   if(mode==='revision')f.sql.exec("UPDATE mail_customer_approvals SET preference_revision='changed'");
   assert.equal((await confirmCustomerVerification(confirm)).state,'not-confirmed');
  }finally{f.sql.close();}
 }
});
test('shared owner quota includes previously reserved owner messages',async()=>{
 const f=await fixture(1);try{
  f.sql.prepare("INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,state) VALUES(?,?,?,1,'invoice',?,?,?,'reserved')").run('owner-1','f'.repeat(64),'device-1','prior',Math.floor(Date.now()/86400000),Math.floor(Date.now()/1000));
  assert.equal((await requestCustomerVerification(f.args)).state,'held-for-review');assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});
test('customer verification route is disabled by default and rejects arbitrary address input',async()=>{
 const f=await fixture();try{
  const env={MAIL_RELAY_MODE:'staging',DB:f.db,MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test',MAIL_SENDER:'sender@example.com',MAIL_GLOBAL_DAILY_LIMIT:10,MAIL_CUSTOMER_VERIFICATION_SECRET:secret};
  const req=b=>new Request('https://relay.example.com/v1/customer-verification/request',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'},body:JSON.stringify(b)});
  assert.equal((await handleManagedMail(req(body),env,{fetchImpl:f.args.fetchImpl})).status,503);
  assert.equal((await handleManagedMail(req({...body,email:'other@example.com'}),{...env,MAIL_CUSTOMER_VERIFICATION_ENABLED:'true'},{fetchImpl:f.args.fetchImpl})).status,400);
  assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});

test('revocation prevents OTP confirmation and subsequent verification requests',async()=>{
 const f=await fixture();try{
  const result=await requestCustomerVerification(f.args),code=f.code();
  assert.equal((await revokeCustomerConsent({db:f.db,token,body:{consentKey:await customerConsentKey(body)}})).state,'revoked');
  assert.equal((await confirmCustomerVerification({...f.args,body:{...body,challengeId:result.challengeId,code}})).state,'not-confirmed');
  f.sql.exec('UPDATE mail_customer_approvals SET requested_at=0');
  assert.equal((await requestCustomerVerification(f.args)).state,'held-for-review');
  assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});
