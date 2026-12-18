import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareManagedProviderRequest,submitManagedProviderMail,managedSenderConfiguration} from '../cloud/mail-relay/brevo-provider.mjs';

const common={authorizedRecipient:'owner@example.com',sender:'notifications@example.com',kind:'registration-welcome',rendered:{subject:'Welcome',html:'<p>Welcome</p>',text:'Welcome'}};
const pdf={name:'10010.pdf',content:Buffer.from('%PDF-1.4\n%%EOF').toString('base64')};
test('provider payload has exactly one trusted recipient and fixed configured sender',()=>{
 const result=prepareManagedProviderRequest(common);
 assert.deepEqual(result.to,[{email:'owner@example.com'}]);
 assert.deepEqual(result.sender,{email:'notifications@example.com',name:'ARS Distributors'});
 for(const key of ['to','from','sender','cc','bcc','replyTo','headers','templateId','scheduledAt','messageVersions']){
  assert.throws(()=>prepareManagedProviderRequest({...common,rendered:{...common.rendered,[key]:'other@example.com'}}),/Unsupported/);
 }
 assert.throws(()=>prepareManagedProviderRequest({...common,authorizedRecipient:'owner@example.com,other@example.com'}),/Invalid/);
 assert.throws(()=>prepareManagedProviderRequest({...common,rendered:{...common.rendered,subject:'hello\r\nBcc: x@example.com'}}),/Invalid/);
});
test('only invoice jobs can attach one bounded inline PDF',()=>{
 assert.deepEqual(prepareManagedProviderRequest({...common,kind:'invoice',rendered:{...common.rendered,attachment:pdf}}).attachment,[pdf]);
 assert.throws(()=>prepareManagedProviderRequest({...common,rendered:{...common.rendered,attachment:pdf}}));
 for(const attachment of [undefined,{...pdf,url:'https://example.com/file.pdf'},{...pdf,name:'../invoice.pdf'},{...pdf,content:'bm90IHBkZg=='},{...pdf,content:'JVBERi0x'+'A'.repeat(8*1024*1024)}]){
  assert.throws(()=>prepareManagedProviderRequest({...common,kind:'invoice',rendered:{...common.rendered,attachment}}));
 }
});
test('no network call before successful mandatory reservation',async()=>{
 let calls=0;
 const fetchImpl=async()=>{calls++;throw Error('must not run');};
 for(const reserve of [undefined,async()=>false,async()=>{throw Error('storage unavailable');}]){
  const result=await submitManagedProviderMail({...common,apiKey:'test-secret',reserve,fetchImpl});
  assert.equal(result.state,reserve?'uncertain':'not-submitted');
 }
 assert.equal(calls,0);
 assert.deepEqual(await submitManagedProviderMail({...common,apiKey:'',reserve:async()=>true,fetchImpl}),{state:'not-submitted'});
 assert.equal(calls,0);
});
test('fixed HTTPS provider endpoint and accepted response; repeat reservation cannot send twice',async()=>{
 const events=[];
 let reserved=false;
 const reserve=async()=>{events.push('reserve');if(reserved)return false;reserved=true;return true;};
 const fetchImpl=async(url,options)=>{
  events.push('send');
  assert.equal(url,'https://api.brevo.com/v3/smtp/email');
  assert.equal(options.redirect,'manual');
  assert.equal(options.headers['api-key'],'test-secret');
  assert.equal(JSON.parse(options.body).to[0].email,common.authorizedRecipient);
  return {status:201,json:async()=>({messageId:'provider-id'})};
 };
 const args={...common,apiKey:'test-secret',reserve,fetchImpl};
 assert.deepEqual(await submitManagedProviderMail(args),{state:'accepted'});
 assert.deepEqual(await submitManagedProviderMail(args),{state:'uncertain'});
 assert.deepEqual(events,['reserve','send','reserve']);
});
test('owner verification never follows a Brevo redirect or retries it',async()=>{
 for(const status of [301,302,303,307,308]){
  const calls=[];
  const fetchImpl=async(url,options)=>{
   calls.push([url,options.redirect]);
   return new Response(null,{status,headers:{Location:'https://redirect.invalid/'}});
  };
  const result=await submitManagedProviderMail({...common,kind:'owner-verification',apiKey:'test-secret',reserve:async()=>true,fetchImpl});
  assert.deepEqual(calls,[['https://api.brevo.com/v3/smtp/email','manual']]);
  assert.deepEqual(result,{state:'uncertain'});
 }
});
test('ambiguous outcomes do not trigger provider retries or return raw errors',async()=>{
 for(const result of [new Error('sensitive network error'),{status:429},{status:503},{status:201,json:async()=>({})},{status:201,json:async()=>{throw Error('bad response');}}]){
  let calls=0;
  const fetchImpl=async()=>{calls++;if(result instanceof Error)throw result;return result;};
  assert.deepEqual(await submitManagedProviderMail({...common,apiKey:'test-secret',reserve:async()=>true,fetchImpl}),{state:'uncertain'});
  assert.equal(calls,1);
 }
});

test('all four document kinds reject truncated PDF before reservation or provider submission',async()=>{
 let reservations=0,sends=0;
 for(const kind of ['invoice','customer-invoice','customer-quotation','customer-monthly-statement']){
  const valid={...common,kind,rendered:{...common.rendered,attachment:pdf}};
  assert.deepEqual(prepareManagedProviderRequest(valid).attachment,[pdf]);
  for(const content of [Buffer.from('%PDF-1.4\ntruncated').toString('base64'),Buffer.from('%PDF-1.4\n%%EOF\nextra').toString('base64')]){
   const args={...valid,rendered:{...valid.rendered,attachment:{...pdf,content}}};
   assert.throws(()=>prepareManagedProviderRequest(args),/Incomplete document PDF/);
   assert.deepEqual(await submitManagedProviderMail({...args,apiKey:'fixture',reserve:async()=>{reservations++;return true;},fetchImpl:async()=>{sends++;throw Error('must not run');}}),{state:'not-submitted'});
  }
 }
 assert.equal(reservations,0);assert.equal(sends,0);
});

test('trusted dual sender configuration routes account emails to RS Nextward and customer communications to ARS',()=>{
 const sender=managedSenderConfiguration({MAIL_SYSTEM_SENDER:'system@example.com',MAIL_BUSINESS_SENDER:'billing@example.com'});
 for(const kind of ['owner-verification','registration-welcome','password-recovery','daily-summary']){
  assert.deepEqual(prepareManagedProviderRequest({...common,sender,kind}).sender,{email:'system@example.com',name:'RS Nextward'});
 }
 for(const kind of ['customer-mailbox-verification','customer-payment-receipt','customer-registration','customer-cheque-status','customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder','customer-settled-account','customer-invoice-cancellation','customer-partial-return','customer-fifo-receipt','customer-refund-payment','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created']){
  assert.deepEqual(prepareManagedProviderRequest({...common,sender,kind}).sender,{email:'billing@example.com',name:'ARS Distributors'});
 }
 const pdf={name:'invoice.pdf',content:Buffer.from('%PDF-1.4\n%%EOF').toString('base64')};
 for(const kind of ['invoice','customer-invoice','customer-quotation','customer-monthly-statement']){
  assert.deepEqual(prepareManagedProviderRequest({...common,sender,kind,rendered:{...common.rendered,attachment:pdf}}).sender,{email:'billing@example.com',name:'ARS Distributors'});
 }
 assert.equal(managedSenderConfiguration({MAIL_SENDER:'legacy@example.com'}),'legacy@example.com');
});
test('incomplete or invalid dual sender deployment fails closed before reservation or submission',async()=>{
 for(const env of [
  {MAIL_SENDER:'legacy@example.com',MAIL_SYSTEM_SENDER:'system@example.com'},
  {MAIL_SENDER:'legacy@example.com',MAIL_BUSINESS_SENDER:'billing@example.com'},
  {MAIL_SYSTEM_SENDER:'system@example.com',MAIL_BUSINESS_SENDER:'SYSTEM@example.com'},
  {MAIL_SYSTEM_SENDER:'system@example.com',MAIL_BUSINESS_SENDER:'billing@example.com\r\nBcc:x@example.com'}
 ])assert.throws(()=>managedSenderConfiguration(env));
 let reserved=0,sent=0;
 const result=await submitManagedProviderMail({...common,sender:{system:'system@example.com'},apiKey:'fixture',reserve:async()=>{reserved++;return true;},fetchImpl:async()=>{sent++;throw Error('unexpected');}});
 assert.deepEqual(result,{state:'not-submitted'});
 assert.equal(reserved,0);assert.equal(sent,0);
});
