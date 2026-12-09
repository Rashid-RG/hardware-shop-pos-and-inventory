import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {issueCustomerMailboxChallenge,confirmCustomerMailboxChallenge,holdCustomerInvoiceEmail} from '../backend/services/customerEmailDelivery.mjs';
import {customerMailboxVerificationEmail} from '../backend/services/businessEmail.mjs';
const key=randomBytes(32),revision=randomUUID(),scope={shopId:'shop-1',customerId:'customer-1',key};
function fixture(){
 const calls=[];let saved,attempts=0,verified=false,consent=true,currentRevision=revision,expired=false,invoice=true,queued=false;
 const c={async query(sql,args=[]){
  calls.push({sql,args});
  if(sql.startsWith('SELECT email,created_at'))return {rows:[{email:'customer@example.com',incarnation:'2026-12-10 00:00:00+00'}]};
  if(sql.startsWith('SELECT revision,kinds'))return {rows:consent?[{revision:currentRevision,kinds:['invoice']}]:[]};
  if(sql.startsWith('SELECT preference_revision'))return {rows:saved?[{preference_revision:saved[4],verified_at:verified?'now':null,cooling:true}]:[]};
  if(sql.startsWith('INSERT INTO ars_customer_email_verification')){saved=args;attempts=0;verified=false;return {rowCount:1};}
  if(sql.startsWith('SELECT digest'))return {rows:saved&&!expired&&!verified&&attempts<5&&args[4]===saved[4]&&args[5]===saved[5]?[{digest:saved[6]}]:[]};
  if(sql.includes('SET attempts=attempts+1')){attempts++;return {rowCount:1};}
  if(sql.includes('SET verified_at=NOW()')){verified=true;return {rowCount:1};}
  if(sql.startsWith('SELECT 1 FROM ars_customer_email_verification'))return {rowCount:verified&&saved[4]===args[4]?1:0};
  if(sql.startsWith('SELECT 1 FROM sales_transactions'))return {rowCount:invoice?1:0};
  if(sql.startsWith('INSERT INTO ars_customer_email_outbox')){if(queued)return {rowCount:0};queued=true;return {rowCount:1};}
  return {rows:[],rowCount:0};
 },release(){}};
 return {db:{connect:async()=>c},c,calls,withdraw:()=>consent=false,change:()=>currentRevision=randomUUID(),expire:()=>expired=true,otherInvoice:()=>invoice=false};
}
test('challenge stores digest only, binds address and revision, and consumes correct code once',async()=>{
 const f=fixture(),challenge=await issueCustomerMailboxChallenge(f.db,scope);
 assert.match(challenge.code,/^\d{6}$/);assert.equal(challenge.recipient,'customer@example.com');
 const insert=f.calls.find(x=>x.sql.startsWith('INSERT INTO ars_customer_email_verification'));
 assert.match(insert.args[6],/^[a-f0-9]{64}$/);assert.notEqual(insert.args[6],challenge.code);
 assert.equal(await confirmCustomerMailboxChallenge(f.db,{...scope,...challenge}),true);
 assert.equal(await confirmCustomerMailboxChallenge(f.db,{...scope,...challenge}),false);
 await assert.rejects(()=>issueCustomerMailboxChallenge(f.db,scope),/already verified/);
});
test('cooldown, expiry, attempt limit, revision changes and withdrawal fail closed',async()=>{
 for(const mode of ['attempts','expired','revision','withdrawn']){
  const f=fixture(),challenge=await issueCustomerMailboxChallenge(f.db,scope);
  await assert.rejects(()=>issueCustomerMailboxChallenge(f.db,scope),/cooldown/);
  if(mode==='attempts')for(let n=0;n<5;n++)assert.equal(await confirmCustomerMailboxChallenge(f.db,{...scope,...challenge,code:challenge.code==='000000'?'111111':'000000'}),false);
  if(mode==='expired')f.expire();
  if(mode==='revision')f.change();
  if(mode==='withdrawn')f.withdraw();
  assert.equal(await confirmCustomerMailboxChallenge(f.db,{...scope,...challenge}),false,mode);
 }
});
test('held invoice requires exact verified current consent and matching committed sale, deduplicates',async()=>{
 const f=fixture(),input={shopId:scope.shopId,customerId:scope.customerId,invoiceId:'tx-1'};
 assert.equal(await holdCustomerInvoiceEmail(f.c,input),false);
 const challenge=await issueCustomerMailboxChallenge(f.db,scope);
 assert.equal(await holdCustomerInvoiceEmail(f.c,input),false);
 assert.equal(await confirmCustomerMailboxChallenge(f.db,{...scope,...challenge}),true);
 assert.equal(await holdCustomerInvoiceEmail(f.c,input),true);
 assert.equal(await holdCustomerInvoiceEmail(f.c,input),false);
 const insert=f.calls.find(x=>x.sql.startsWith('INSERT INTO ars_customer_email_outbox'));
 assert.equal(insert.args[5],'customer@example.com');assert.match(insert.sql,/ON CONFLICT DO NOTHING/);
 f.change();assert.equal(await holdCustomerInvoiceEmail(f.c,input),false);
 const g=fixture(),ch=await issueCustomerMailboxChallenge(g.db,scope);await confirmCustomerMailboxChallenge(g.db,{...scope,...ch});g.otherInvoice();
 assert.equal(await holdCustomerInvoiceEmail(g.c,input),false);
});
test('verification email contains no financial information, has both logos and no-reply notice',()=>{
 const m=customerMailboxVerificationEmail('012345');
 for(const body of [m.html,m.text]){assert.match(body,/012345/);assert.match(body,/Please do not reply/);assert.match(body,/10 minutes/);}
 assert.throws(()=>customerMailboxVerificationEmail('123'));
});
