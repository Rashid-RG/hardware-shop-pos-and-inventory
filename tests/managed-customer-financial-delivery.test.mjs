import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {hashInstallationCredential} from '../cloud/mail-relay/delivery-ledger.mjs';
import {renderCustomerFinancialNotification,submitCustomerFinancialNotification} from '../cloud/mail-relay/customer-financial-delivery.mjs';
import {handleManagedMail} from '../cloud/mail-relay/worker.mjs';
import {revokeCustomerConsent,customerConsentKey} from '../cloud/mail-relay/customer-revocation.mjs';
const token='A'.repeat(43),revision='12345678-1234-4123-8123-123456789abc';
const proof=email=>createHash('sha256').update(JSON.stringify(['ARS customer address v1',email])).digest('hex');
const body={binding:{shopId:'shop-1',customerId:'customer-1',preferenceRevision:revision,addressProof:proof('customer@example.com')},sourceId:'invoice-1',shopName:'ARS Distributors',snapshot:{invoice:{id:'invoice-1',invoiceNumber:'10010',customerName:'A & B',date:'2026-12-10T00:00:00Z',paymentMethod:'Credit Account',total:100},attachment:{content:Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64')}}};
const receipt={...body,sourceId:'pay-1',snapshot:{reference:'pay-1',customerName:'A & B',date:'2026-12-10',amount:40,method:'Cash',balanceAfter:60,balanceScope:'invoice',invoiceNumber:'10010'}};
async function fixture(limit=10){
 const sql=new DatabaseSync(':memory:');
 for(const name of ['0001_delivery.sql','0004_password_recovery_delivery.sql','0006_supplier_notifications.sql','0007_customer_verification.sql','0008_customer_financial_delivery.sql','0009_customer_revocations.sql','0010_customer_registration_delivery.sql','0011_customer_quotation_delivery.sql','0012_customer_cheque_delivery.sql','0013_customer_reminder_delivery.sql','0014_customer_statement_delivery.sql','0015_customer_settlement_delivery.sql','0016_customer_return_delivery.sql','0017_customer_fifo_delivery.sql','0018_customer_refund_delivery.sql','0019_customer_reminder_policy_revision.sql'])sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/'+name,import.meta.url),'utf8'));
 const now=Math.floor(Date.now()/1000);
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-1','owner@example.com',1,1,1,limit);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-1','owner-1',1,await hashInstallationCredential(token),'notifications',now+3600,0);
 sql.prepare('INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled,challenge_installation_id,verified_at) VALUES(?,?,?,?,?,?,1,?,?)').run('owner-1',1,'shop-1','customer-1',revision,'customer@example.com','device-1',now);
 sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-invoice');
 const db={prepare(q){return {bind(...args){return {async first(){return sql.prepare(q).get(...args);}};}};}};
 const sends=[];const fetchImpl=async(url,options)=>{sends.push(JSON.parse(options.body));return {status:201,json:async()=>({messageId:'fixture-id'})};};
 return {sql,db,sends,args:{db,token,kind:'customer-invoice',body,apiKey:'test',sender:'sender@example.com',globalDailyLimit:20,fetchImpl}};
}
test('verified customer invoice goes only to hosted recipient; replay and owner copy stay separate',async()=>{
 const f=await fixture();try{
  assert.equal((await submitCustomerFinancialNotification(f.args)).state,'accepted');
  assert.deepEqual(f.sends[0].to,[{email:'customer@example.com'}]);
  assert.equal(f.sends[0].attachment[0].name,'Invoice-10010.pdf');
  assert.equal((await submitCustomerFinancialNotification(f.args)).state,'held-for-review');
  assert.equal(f.sends.length,1);
  assert.equal(f.sql.prepare('SELECT kind FROM mail_delivery_ledger').get().kind,'customer-invoice');
 }finally{f.sql.close();}
});
test('wrong address, unverified approval, revoked permission, or missing kind grant blocks submission',async()=>{
 for(const change of ['address','unverified','withdrawn','grant','installation']){
  const f=await fixture();try{
   if(change==='address')f.args.body={...body,binding:{...body.binding,addressProof:proof('other@example.com')}};
   if(change==='unverified')f.sql.exec('UPDATE mail_customer_approvals SET verified_at=NULL');
   if(change==='withdrawn')f.sql.exec('UPDATE mail_customer_approvals SET enabled=0');
   if(change==='grant')f.sql.exec('UPDATE mail_customer_financial_grants SET enabled=0');
   if(change==='installation')f.sql.exec('UPDATE mail_installations SET revoked=1');
   assert.notEqual((await submitCustomerFinancialNotification(f.args)).state,'accepted');assert.equal(f.sends.length,0);
  }finally{f.sql.close();}
 }
});
test('payment permission independent of invoice permission and shared quotas include both',async()=>{
 const f=await fixture(1);try{
  assert.equal((await submitCustomerFinancialNotification({...f.args,kind:'customer-payment-receipt',body:receipt})).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-payment-receipt');
  assert.equal((await submitCustomerFinancialNotification({...f.args,kind:'customer-payment-receipt',body:receipt})).state,'accepted');
  assert.match(f.sends[0].textContent,/Remaining invoice balance at payment: LKR 60.00/);
  assert.equal(f.sends[0].attachment,undefined);
  assert.equal((await submitCustomerFinancialNotification(f.args)).state,'held-for-review');
 }finally{f.sql.close();}
});
test('ambiguous provider submission cannot be replayed',async()=>{
 const f=await fixture();try{
  let attempts=0;
  assert.equal((await submitCustomerFinancialNotification({...f.args,fetchImpl:async()=>{attempts++;throw Error('lost');}})).state,'uncertain');
  assert.equal((await submitCustomerFinancialNotification(f.args)).state,'held-for-review');
  assert.equal(attempts,1);assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});
test('only approved input fields and fixed templates, staging route disabled by default',async()=>{
 assert.throws(()=>renderCustomerFinancialNotification('customer-invoice',{...body,to:'other@example.com'}));
 assert.throws(()=>renderCustomerFinancialNotification('customer-invoice',{...body,snapshot:{...body.snapshot,html:'arbitrary'}}));
 assert.throws(()=>renderCustomerFinancialNotification('customer-payment-receipt',{...receipt,snapshot:{...receipt.snapshot,amount:0}}));
 const f=await fixture();try{
  const req=()=>new Request('https://relay.example.com/v1/customer-notifications/customer-invoice',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'},body:JSON.stringify(body)});
  const env={MAIL_RELAY_MODE:'staging',DB:f.db,MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test',MAIL_SENDER:'sender@example.com',MAIL_GLOBAL_DAILY_LIMIT:20};
  assert.equal((await handleManagedMail(req(),env,{fetchImpl:f.args.fetchImpl})).status,503);
  assert.equal((await handleManagedMail(req(),{...env,MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'},{fetchImpl:f.args.fetchImpl})).status,200);
  assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});

test('hosted revocation persists across approval re-enable and is safe to repeat',async()=>{
 const f=await fixture();try{
  const consentKey=await customerConsentKey(body.binding);
  assert.equal((await revokeCustomerConsent({db:f.db,token,body:{consentKey}})).state,'revoked');
  assert.equal((await revokeCustomerConsent({db:f.db,token,body:{consentKey}})).state,'revoked');
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM mail_customer_revocations').get().n,1);
  f.sql.exec('UPDATE mail_customer_approvals SET enabled=1; UPDATE mail_customer_financial_grants SET enabled=1;');
  assert.equal((await submitCustomerFinancialNotification(f.args)).state,'held-for-review');
  assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});

test('customer registration requires separate grant, respects revocation and uses stable source identity',async()=>{
 const f=await fixture();try{
  const registration={...body,sourceId:body.binding.customerId,snapshot:{customerName:'A & B'}};
  const args={...f.args,kind:'customer-registration',body:registration};
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-registration');
  assert.throws(()=>renderCustomerFinancialNotification('customer-registration',{...registration,sourceId:'other'}));
  assert.throws(()=>renderCustomerFinancialNotification('customer-registration',{...registration,snapshot:{customerName:'A',amount:20}}));
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');
  assert.deepEqual(f.sends[0].to,[{email:'customer@example.com'}]);
  assert.equal(f.sends[0].attachment,undefined);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});
test('registration route requires its own activation flag in addition to financial flag',async()=>{
 const f=await fixture();try{
  const req=()=>new Request('https://relay.example.com/v1/customer-notifications/customer-registration',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'},body:JSON.stringify({...body,sourceId:body.binding.customerId,snapshot:{customerName:'A'}})});
  const env={MAIL_RELAY_MODE:'staging',DB:f.db,MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test',MAIL_SENDER:'sender@example.com',MAIL_GLOBAL_DAILY_LIMIT:20,MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'};
  assert.equal((await handleManagedMail(req(),env,{fetchImpl:f.args.fetchImpl})).status,503);assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});

test('quotation requires its own grant and a bounded PDF; expired or mutated payload is rejected',async()=>{
 const f=await fixture();try{
  const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
  const quote={...body,sourceId:'q-1',snapshot:{quotation:{id:'q-1',customerName:'A & B',quoteNumber:'QTN-1001',day:today,validUntil:today,total:170},attachment:body.snapshot.attachment}};
  const args={...f.args,kind:'customer-quotation',body:quote};
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-quotation');
  for(const patch of [{quotation:{...quote.snapshot.quotation,validUntil:'2000-01-01'}},{quotation:{...quote.snapshot.quotation,id:'wrong'}},{attachment:{content:Buffer.from('%PDF-1.4 broken').toString('base64')}}]){
   assert.equal((await submitCustomerFinancialNotification({...args,body:{...quote,snapshot:{...quote.snapshot,...patch}}})).state,'not-submitted');
  }
  assert.equal(f.sends.length,0);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');
  assert.equal(f.sends[0].attachment[0].name,'Quotation-QTN-1001.pdf');assert.deepEqual(f.sends[0].to,[{email:'customer@example.com'}]);
  assert.match(f.sends[0].textContent,/not a sales invoice/);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});
test('quotation route stays disabled with only the general financial flag enabled',async()=>{
 const f=await fixture();try{
  const req=new Request('https://relay.example.com/v1/customer-notifications/customer-quotation',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'},body:JSON.stringify(body)});
  const env={MAIL_RELAY_MODE:'staging',DB:f.db,MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test',MAIL_SENDER:'sender@example.com',MAIL_GLOBAL_DAILY_LIMIT:20,MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'};
  assert.equal((await handleManagedMail(req,env,{fetchImpl:f.args.fetchImpl})).status,503);assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});

test('cheque notices require a distinct grant, stable event ID, no private fields or attachment',async()=>{
 const f=await fixture();try{
  const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
  const cheque={...body,sourceId:'event-1',snapshot:{eventId:'event-1',reference:'cheque-1',customerName:'A & B',status:'Cleared',date:today,amount:100}};
  const args={...f.args,kind:'customer-cheque-status',body:cheque};
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-cheque-status');
  for(const patch of [{eventId:'other'},{status:'Paid'},{amount:0},{bankAccount:'private'},{attachment:body.snapshot.attachment}])assert.equal((await submitCustomerFinancialNotification({...args,body:{...cheque,snapshot:{...cheque.snapshot,...patch}}})).state,'not-submitted');
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');
  assert.match(f.sends[0].textContent,/corresponding payment have been recorded/);assert.equal(f.sends[0].attachment,undefined);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});

function reminderArgs(f,kind='overdue-reminder'){
 const today=new Date(Date.now()+19800000).toISOString().slice(0,10);
 return {...f.args,kind:'customer-'+kind,body:{...body,sourceId:today,snapshot:{customerName:'Customer',kind,day:today,accountBalance:100,reminderAmount:40,billCount:1}}};
}
function grantReminder(f,kind,customer='customer-1'){
 f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1',customer,1,revision,'customer-'+kind);
}
test('daily reminder identity spans categories but separates customers and requires grants',async()=>{
 const f=await fixture();try{
  const args=reminderArgs(f);assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  grantReminder(f,'overdue-reminder');grantReminder(f,'due-reminder');grantReminder(f,'upcoming-reminder');
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');
  for(const kind of ['due-reminder','upcoming-reminder','overdue-reminder'])assert.equal((await submitCustomerFinancialNotification(reminderArgs(f,kind))).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled,challenge_installation_id,verified_at) VALUES(?,?,?,?,?,?,1,?,?)').run('owner-1',1,'shop-1','customer-2',revision,'second@example.com','device-1',Math.floor(Date.now()/1000));
  grantReminder(f,'due-reminder','customer-2');const other=reminderArgs(f,'due-reminder');other.body={...other.body,binding:{...body.binding,customerId:'customer-2',addressProof:proof('second@example.com')}};
  assert.equal((await submitCustomerFinancialNotification(other)).state,'accepted');assert.equal(f.sends.length,2);assert.deepEqual(f.sends[1].to,[{email:'second@example.com'}]);
 }finally{f.sql.close();}
});
test('hosted overdue cooldown survives local restore; uncertain prior attempts count and policy boundary is exact',async()=>{
 for(const [interval,age,expected] of [[null,29,'held-for-review'],[null,30,'accepted'],[7,6,'held-for-review'],[7,7,'accepted'],[3,2,'held-for-review'],[3,3,'accepted']]){
  const f=await fixture();try{
   grantReminder(f,'overdue-reminder');const args=reminderArgs(f),prior=new Date(Date.parse(args.body.sourceId)-age*86400000).toISOString().slice(0,10);
   if(interval!==null)f.sql.prepare('INSERT INTO mail_customer_reminder_policy VALUES(?,?,?,?,?)').run('owner-1','shop-1','customer-1',interval,revision);
   const key=createHash('sha256').update(JSON.stringify(['ARS customer daily reminder v1','owner-1','shop-1','customer-1',prior])).digest('hex');const stamp=Math.floor(Date.now()/1000)-age*86400;
   f.sql.prepare('INSERT INTO mail_delivery_ledger(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,settled_at,state) VALUES(?,?,?,?,?,?,?,?,?,?)').run('owner-1',key,'device-1',1,'customer-overdue-reminder','prior',Math.floor(stamp/86400),stamp,stamp,'uncertain');
   assert.equal((await submitCustomerFinancialNotification(args)).state,expected);assert.equal(f.sends.length,expected==='accepted'?1:0);
  }finally{f.sql.close();}
 }
});
test('reminder rejects outdated dates, mismatched kind, impossible balance and remains disabled without its flag',async()=>{
 const f=await fixture();try{
  const args=reminderArgs(f);grantReminder(f,'overdue-reminder');
  for(const patch of [{day:'2000-01-01'},{kind:'due-reminder'},{reminderAmount:101},{billCount:0},{attachment:body.snapshot.attachment}])assert.equal((await submitCustomerFinancialNotification({...args,body:{...args.body,snapshot:{...args.body.snapshot,...patch}}})).state,'not-submitted');
  const req=new Request('https://relay.example.com/v1/customer-notifications/customer-overdue-reminder',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'},body:JSON.stringify(args.body)});
  const env={MAIL_RELAY_MODE:'staging',DB:f.db,MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test',MAIL_SENDER:'sender@example.com',MAIL_GLOBAL_DAILY_LIMIT:20,MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'};
  assert.equal((await handleManagedMail(req,env,{fetchImpl:f.args.fetchImpl})).status,503);assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});

function statementArgs(f){
 const today=new Date(Date.now()+19800000).toISOString().slice(0,10),to=new Date(Date.parse(today.slice(0,7)+'-01')-86400000).toISOString().slice(0,10),month=to.slice(0,7);
 return {...f.args,kind:'customer-monthly-statement',body:{...body,sourceId:month,snapshot:{statement:{customerName:'Customer',from:month+'-01',to,opening:100,debit:50,credit:40,closing:110},attachment:body.snapshot.attachment}}};
}
test('statement grants and monthly identity are customer-scoped, and incorrect period or PDF is rejected',async()=>{
 const f=await fixture();try{
  const args=statementArgs(f);assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-monthly-statement');
  const m=args.body.snapshot.statement;
  for(const patch of [{statement:{...m,closing:111}},{statement:{...m,to:m.from}},{attachment:{content:Buffer.from('%PDF-1.4 broken').toString('base64')}}])assert.equal((await submitCustomerFinancialNotification({...args,body:{...args.body,snapshot:{...args.body.snapshot,...patch}}})).state,'not-submitted');
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');assert.equal(f.sends[0].attachment[0].name,'Statement-'+args.body.sourceId+'.pdf');assert.match(f.sends[0].textContent,/not necessarily the current amount due/);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled,challenge_installation_id,verified_at) VALUES(?,?,?,?,?,?,1,?,?)').run('owner-1',1,'shop-1','customer-2',revision,'second@example.com','device-1',Math.floor(Date.now()/1000));
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-2',1,revision,'customer-monthly-statement');
  assert.equal((await submitCustomerFinancialNotification({...args,body:{...args.body,binding:{...body.binding,customerId:'customer-2',addressProof:proof('second@example.com')}}})).state,'accepted');assert.equal(f.sends.length,2);
 }finally{f.sql.close();}
});
test('statement route needs its dedicated feature flag',async()=>{
 const f=await fixture();try{
  const args=statementArgs(f),req=new Request('https://relay.example.com/v1/customer-notifications/customer-monthly-statement',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'},body:JSON.stringify(args.body)});
  const env={MAIL_RELAY_MODE:'staging',DB:f.db,MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test',MAIL_SENDER:'sender@example.com',MAIL_GLOBAL_DAILY_LIMIT:20,MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'};
  assert.equal((await handleManagedMail(req,env,{fetchImpl:f.args.fetchImpl})).status,503);assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});

test('settlement delivery requires positive exact event, dedicated permission and no replay',async()=>{
 const f=await fixture();try{
  const eventId='a'.repeat(64),day=new Date(Date.now()+19800000).toISOString().slice(0,10),args={...f.args,kind:'customer-settled-account',body:{...body,sourceId:eventId,snapshot:{eventId,customerName:'Customer',day,collectedAmount:100}}};
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-settled-account');
  for(const patch of [{eventId:'b'.repeat(64)},{day:'2000-01-01'},{collectedAmount:0},{balanceAfter:1}])assert.equal((await submitCustomerFinancialNotification({...args,body:{...args.body,snapshot:{...args.body.snapshot,...patch}}})).state,'not-submitted');
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');assert.match(f.sends[0].textContent,/Outstanding at settlement: LKR 0.00/);assert.equal(f.sends[0].attachment,undefined);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});

test('cancellation and return have separate grants, exact event IDs, and no cash refund assertion',async()=>{
 const f=await fixture();try{
  const date=new Date(Date.now()+19800000).toISOString().slice(0,10);
  for(const kind of ['invoice-cancellation','partial-return']){
   const snapshot={eventId:'event-'+kind,kind,customerName:'Customer',invoiceNumber:'10010',date,amount:100,...(kind==='partial-return'?{receivableReduction:100}:{})};
   const args={...f.args,kind:'customer-'+kind,body:{...body,sourceId:snapshot.eventId,snapshot}};
   assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
   f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,args.kind);
   for(const patch of [{eventId:'wrong'},{amount:0},{cashRefunded:true},{receivableReduction:20}])assert.equal((await submitCustomerFinancialNotification({...args,body:{...args.body,snapshot:{...snapshot,...patch}}})).state,'not-submitted');
   assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');assert.match(f.sends.at(-1).textContent,/not confirmation that cash has been refunded/);
   assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  }
  assert.equal(f.sends.length,2);
 }finally{f.sql.close();}
});

test('FIFO receipt requires its own grant, reconciled split and one stable batch identity',async()=>{
 const f=await fixture();try{
  const snapshot={reference:'batch-1',customerName:'Customer',date:new Date(Date.now()+19800000).toISOString().slice(0,10),amount:100,method:'Cash',balanceAfter:50,billCount:2,saleAmount:60,historicalAmount:40};
  const args={...f.args,kind:'customer-fifo-receipt',body:{...body,sourceId:snapshot.reference,snapshot}};
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,args.kind);
  for(const patch of [{reference:'other'},{saleAmount:59},{billCount:0},{method:'Cheque'},{balanceAfter:-1},{accountId:'private'}])assert.equal((await submitCustomerFinancialNotification({...args,body:{...args.body,snapshot:{...snapshot,...patch}}})).state,'not-submitted');
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');assert.match(f.sends[0].textContent,/Remaining account balance at payment: LKR 50.00/);assert.equal(f.sends[0].attachment,undefined);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});

test('recorded refund needs its own grant, exact breakdown, and no bank settlement assertion',async()=>{
 const f=await fixture();try{
  const snapshot={eventId:'invoice-1',customerName:'A & B',invoiceNumber:'10010',date:new Date(Date.now()+19800000).toISOString().slice(0,10),invoiceTotal:100,refundAmount:60,debtCancelled:40,cashAmount:20,bankTransferAmount:10,clearedChequeAmount:30};
  const args={...f.args,kind:'customer-refund-payment',body:{...body,sourceId:snapshot.eventId,snapshot}};
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,args.kind);
  for(const patch of [{eventId:'other'},{refundAmount:0},{debtCancelled:39},{cashAmount:19},{bankTransferAmount:-1},{bankSettled:true},{attachment:body.snapshot.attachment},{date:'2099-01-01'}])assert.equal((await submitCustomerFinancialNotification({...args,body:{...args.body,snapshot:{...snapshot,...patch}}})).state,'not-submitted');
  assert.equal((await submitCustomerFinancialNotification(args)).state,'accepted');
  assert.match(f.sends[0].textContent,/Total recorded refund: LKR 60.00/);assert.match(f.sends[0].textContent,/does not independently confirm bank settlement/);
  assert.match(f.sends[0].htmlContent,/A &amp; B/);assert.equal(f.sends[0].attachment,undefined);assert.deepEqual(f.sends[0].to,[{email:'customer@example.com'}]);
  assert.equal((await submitCustomerFinancialNotification(args)).state,'held-for-review');assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});
test('refund status and submission routes are separately gated',async()=>{
 const f=await fixture();try{
  const env={MAIL_RELAY_MODE:'staging',DB:f.db,MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test',MAIL_SENDER:'sender@example.com',MAIL_GLOBAL_DAILY_LIMIT:20,MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'};
  for(const suffix of ['', '/status']){
   const req=new Request('https://relay.example.com/v1/customer-notifications/customer-refund-payment'+suffix,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','cf-connecting-ip':'192.0.2.1'},body:JSON.stringify(suffix?body.binding:body)});
   assert.equal((await handleManagedMail(req,env,{fetchImpl:f.args.fetchImpl})).status,503);
  }
  assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});

test('lost hosted reservation response holds the durable event as uncertain and never calls provider',async()=>{
 const f=await fixture();try{
  const db={prepare(q){return {bind(...args){const original=f.db.prepare(q).bind(...args);return {async first(){const result=await original.first();if(q.startsWith('INSERT INTO mail_delivery_ledger'))throw Error('lost response after commit');return result;}};}};}};
  assert.equal((await submitCustomerFinancialNotification({...f.args,db})).state,'uncertain');
  assert.equal(f.sql.prepare('SELECT state FROM mail_delivery_ledger').get().state,'reserved');
  assert.equal(f.sends.length,0);
  assert.equal((await submitCustomerFinancialNotification(f.args)).state,'held-for-review');
  assert.equal(f.sends.length,0);
 }finally{f.sql.close();}
});
test('provider accepted but hosted settlement write failed is uncertain and cannot replay',async()=>{
 const f=await fixture();try{
  const db={prepare(q){return {bind(...args){const original=f.db.prepare(q).bind(...args);return {async first(){if(q.startsWith('UPDATE mail_delivery_ledger SET state='))throw Error('lost settlement');return original.first();}};}};}};
  assert.equal((await submitCustomerFinancialNotification({...f.args,db})).state,'uncertain');
  assert.equal(f.sql.prepare('SELECT state FROM mail_delivery_ledger').get().state,'reserved');
  assert.equal(f.sends.length,1);
  assert.equal((await submitCustomerFinancialNotification(f.args)).state,'held-for-review');
  assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});
test('global quota counts reservations including ambiguous attempts across kinds',async()=>{
 const f=await fixture(10);try{
  f.sql.prepare('INSERT INTO mail_customer_financial_grants VALUES(?,?,?,?,?,?,1)').run('owner-1','shop-1','customer-1',1,revision,'customer-payment-receipt');
  const args={...f.args,globalDailyLimit:1};
  let calls=0;
  assert.equal((await submitCustomerFinancialNotification({...args,fetchImpl:async()=>{calls++;throw Error('ambiguous');}})).state,'uncertain');
  assert.equal((await submitCustomerFinancialNotification({...args,kind:'customer-payment-receipt',body:receipt})).state,'held-for-review');
  assert.equal(calls,1);assert.equal(f.sends.length,0);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM mail_delivery_ledger').get().n,1);
 }finally{f.sql.close();}
});
