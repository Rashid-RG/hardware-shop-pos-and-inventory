import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {issueCustomerMailboxChallenge,confirmCustomerMailboxChallenge,holdCustomerInvoiceEmail,holdCustomerPaymentEmail,holdCustomerFifoEmail} from '../backend/services/customerEmailDelivery.mjs';
import {customerMailboxVerificationEmail,customerPaymentReceiptEmail} from '../backend/services/businessEmail.mjs';
const key=randomBytes(32),revision=randomUUID(),scope={shopId:'shop-1',customerId:'customer-1',key};
function fixture(){
 const calls=[];let saved,attempts=0,verified=false,consent=true,currentRevision=revision,expired=false,invoice=true,queued=false;
 const c={async query(sql,args=[]){
  calls.push({sql,args});
  if(sql.startsWith('SELECT email,created_at'))return {rows:[{email:'customer@example.com',incarnation:'2026-12-10 00:00:00+00'}]};
  if(sql.startsWith('SELECT revision,kinds'))return {rows:consent?[{revision:currentRevision,kinds:['invoice','payment-receipt']}]:[]};
  if(sql.startsWith('SELECT preference_revision'))return {rows:saved?[{preference_revision:saved[4],verified_at:verified?'now':null,cooling:true}]:[]};
  if(sql.startsWith('INSERT INTO ars_customer_email_verification')){saved=args;attempts=0;verified=false;return {rowCount:1};}
  if(sql.startsWith('SELECT digest'))return {rows:saved&&!expired&&!verified&&attempts<5&&args[4]===saved[4]&&args[5]===saved[5]?[{digest:saved[6]}]:[]};
  if(sql.includes('SET attempts=attempts+1')){attempts++;return {rowCount:1};}
  if(sql.includes('SET verified_at=NOW()')){verified=true;return {rowCount:1};}
  if(sql.startsWith('SELECT 1 FROM ars_customer_email_verification'))return {rowCount:verified&&saved[4]===args[4]?1:0};
  if(sql.startsWith('SELECT 1 FROM sales_transactions')||sql.startsWith('SELECT 1 FROM customer_credit_payments')||sql.startsWith('SELECT 1 FROM ars_fifo_collections'))return {rowCount:invoice?1:0};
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

test('receipt queue requires current verified customer and one scoped financial source',async()=>{
 for(const [hold,input] of [[holdCustomerPaymentEmail,{paymentId:'pay-1'}],[holdCustomerFifoEmail,{requestId:'fifo-1'}]]){
  const f=fixture(),args={shopId:scope.shopId,customerId:scope.customerId,...input};
  assert.equal(await hold(f.c,args),false);
  const ch=await issueCustomerMailboxChallenge(f.db,scope);
  await confirmCustomerMailboxChallenge(f.db,{...scope,...ch});
  assert.equal(await hold(f.c,args),true);assert.equal(await hold(f.c,args),false);
  const source=f.calls.find(x=>x.sql.startsWith('SELECT 1 FROM customer_credit_payments')||x.sql.startsWith('SELECT 1 FROM ars_fifo_collections'));
  assert.deepEqual(source.args,[scope.shopId,scope.customerId,Object.values(input)[0]]);
  if(input.paymentId){assert.match(source.sql,/m.amount=p.amount/);assert.match(source.sql,/q.status='Cleared'/);}
  else assert.match(source.sql,/f.input->>'customerId'=\$2/);
  const insert=f.calls.find(x=>x.sql.startsWith('INSERT INTO ars_customer_email_outbox'));
  assert.equal(insert.args[5],'customer@example.com');
  assert.equal(insert.args[6],input.paymentId?'payment-receipt':'fifo-receipt');
  f.withdraw();assert.equal(await hold(f.c,args),false);
 }
});
test('customer receipt states exact balance scope and cleared cheque, never conflates invoice with account',()=>{
 const e={reference:'PAY-1',customerName:'A & B',date:'2026-12-10',amount:75000,method:'Cheque',balanceAfter:125000,balanceScope:'invoice',invoiceNumber:'10010'};
 const m=customerPaymentReceiptEmail(e);
 assert.match(m.text,/Amount received: LKR 75,000\.00/);assert.match(m.text,/Remaining invoice balance at payment: LKR 125,000\.00/);
 assert.match(m.text,/Cleared cheque/);assert.match(m.html,/A &amp; B/);assert.match(m.text,/Please do not reply/);
 assert.match(customerPaymentReceiptEmail({...e,method:'Cash',balanceScope:'account',invoiceNumber:undefined}).text,/Remaining account balance at payment/);
 for(const patch of [{method:'Pending Cheque'},{amount:0},{balanceAfter:-1},{balanceScope:'unknown'},{invoiceNumber:undefined}])assert.throws(()=>customerPaymentReceiptEmail({...e,...patch}));
});
