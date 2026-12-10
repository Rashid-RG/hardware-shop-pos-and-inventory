import test from 'node:test';
import assert from 'node:assert/strict';
import {runCustomerEmailWorker,recoverInterruptedCustomerDelivery} from '../backend/services/customerEmailWorker.mjs';
import {createCustomerFinancialAdapter} from '../backend/services/managedCustomerFinancialAdapter.mjs';
const job={id:'job',shopId:'shop',customerId:'c',incarnation:'2026-12-10',kind:'invoice',sourceId:'inv',preferenceRevision:'revision',recipient:'customer@example.com'};
function fixture(){
 let state=null,paused=false,current=true,reserved=false,backoff=false,send=0;const events=[];
 const db={async query(sql,args){if(sql.startsWith('SELECT o.id'))return {rows:current&&(!sql.includes('LIMIT 1')||!state&&!backoff)?[job]:[]};
 if(sql.startsWith('INSERT INTO ars_customer_email_preflight')){backoff=true;events.push('defer');return {rowCount:1};}
 if(sql.startsWith('INSERT INTO ars_customer_email_attempts')){if(state)return {rowCount:0};state='submitting';events.push('intent');return {rowCount:1};}
 if(sql.startsWith('UPDATE ars_customer_email_attempts')){state=args[3]||'uncertain';events.push(state);return {rowCount:1};}
 throw Error('Unexpected query');}};
 const input={db,shop:{id:'shop',name:'ARS Distributors'},allowed:()=>!paused,prepare:async()=>({job,recipient:job.recipient,transportSnapshot:{invoice:{id:'inv'}},validateSource:async()=>true}),inspect:async()=>{events.push('inspect');return true;},guard:{authorizeConsent:async()=>true,async reserve(){events.push('guard');if(reserved)return false;reserved=true;return true;}},submit:async()=>{send++;events.push('submit');return true;}};
 return {input,events,state:()=>state,send:()=>send,pause:()=>{paused=true;},resume:()=>{paused=false;},withdraw:()=>{current=false;}};
}
test('provider acceptance follows both durable intents; second tick cannot resend',async()=>{
 const f=fixture();assert.equal(await runCustomerEmailWorker(f.input),'accepted');assert.deepEqual(f.events,['inspect','intent','guard','submit','accepted']);assert.equal(await runCustomerEmailWorker(f.input),'idle');assert.equal(f.send(),1);
});
test('offline preflight defers without reserving; missing guard fails closed',async()=>{
 const f=fixture();assert.equal(await runCustomerEmailWorker({...f.input,inspect:async()=>false}),'retry');assert.equal(f.state(),null);assert.equal(f.send(),0);assert.deepEqual(f.events,['defer']);assert.equal(await runCustomerEmailWorker(f.input),'idle');
 const g=fixture();assert.equal(await runCustomerEmailWorker({...g.input,guard:null}),'paused');assert.equal(g.send(),0);
});
test('ambiguous provider result and duplicate external intent are never retried',async()=>{
 for(const patch of [{submit:async()=>{throw Error('lost');}},{guard:{authorizeConsent:async()=>true,reserve:async()=>false}}]){
  const f=fixture();assert.equal(await runCustomerEmailWorker({...f.input,...patch}),'uncertain');assert.equal(await runCustomerEmailWorker(f.input),'idle');assert.equal(f.state(),'uncertain');assert.equal(f.send(),0);
 }
});
test('shutdown during submission preserves intent for exclusive restart recovery',async()=>{
 const f=fixture();assert.equal(await runCustomerEmailWorker({...f.input,submit:async()=>{f.pause();return true;}}),'accepted');assert.equal(f.state(),'submitting');f.resume();await recoverInterruptedCustomerDelivery(f.input.db,'shop');assert.equal(f.state(),'uncertain');assert.equal(await runCustomerEmailWorker(f.input),'idle');
});
test('changed consent after reserve cannot submit',async()=>{
 const f=fixture();assert.equal(await runCustomerEmailWorker({...f.input,guard:{authorizeConsent:async()=>true,reserve:async()=>{f.withdraw();return true;}}}),'uncertain');assert.equal(f.send(),0);
});
test('adapter sends structured snapshot to distinct customer route through protected binding',async()=>{
 let captured;const a=createCustomerFinancialAdapter({client:{async customerFinancial(args){captured=args;return {state:'accepted'};}},binding:{credentialId:'cred',ownerId:'owner',installationId:'device',email:'owner@example.com'},shop:{id:'shop',name:'ARS Distributors'}});
 assert.equal(await a.submit(job,{recipient:job.recipient,transportSnapshot:{invoice:{id:'inv'}}},async()=>true),true);
 assert.equal(captured.expectedEmail,'owner@example.com');assert.equal(captured.customerEmail,job.recipient);assert.equal(captured.kind,'customer-invoice');assert.equal(captured.body.sourceId,'inv');
});

test('restored local consent without external authorization cannot submit',async()=>{
 const f=fixture();assert.equal(await runCustomerEmailWorker({...f.input,guard:{...f.input.guard,authorizeConsent:async()=>false}}),'retry');assert.equal(f.send(),0);assert.equal(f.state(),null);
});

test('source changed during remote preflight or after external reservation prevents provider call',async()=>{
 for(const phase of ['inspect','reserve']){
  const f=fixture();let valid=true;
  const prepare=async()=>({...await f.input.prepare(),validateSource:async()=>valid});
  const input={...f.input,prepare};
  if(phase==='inspect')input.inspect=async()=>{valid=false;return true;};
  else input.guard={...f.input.guard,reserve:async()=>{valid=false;return true;}};
  assert.equal(await runCustomerEmailWorker(input),phase==='inspect'?'paused':'uncertain');
  assert.equal(f.send(),0);
 }
});
test('missing source validator fails closed before provider inspection',async()=>{
 const f=fixture();const prepare=async()=>({...await f.input.prepare(),validateSource:undefined});
 assert.equal(await runCustomerEmailWorker({...f.input,prepare}),'retry');assert.equal(f.send(),0);assert.equal(f.state(),null);
});

test('withdrawal during asynchronous source validation blocks remote inspection and transport',async()=>{
 const f=fixture();let consent=true;
 const prepare=async()=>({...await f.input.prepare(),validateSource:async()=>{consent=false;return true;}});
 const guard={...f.input.guard,authorizeConsent:async()=>consent};
 assert.equal(await runCustomerEmailWorker({...f.input,prepare,guard}),'retry');
 assert.deepEqual(f.events,['defer']);assert.equal(f.send(),0);assert.equal(f.state(),null);
});
test('withdrawal during final source validation after durable intent prevents submission',async()=>{
 const f=fixture();let consent=true,reserved=false;
 const prepare=async()=>({...await f.input.prepare(),validateSource:async()=>{if(reserved)consent=false;return true;}});
 const guard={...f.input.guard,authorizeConsent:async()=>consent,reserve:async()=>{reserved=true;return f.input.guard.reserve();}};
 assert.equal(await runCustomerEmailWorker({...f.input,prepare,guard}),'uncertain');
 assert.equal(f.send(),0);assert.equal(f.state(),'uncertain');assert.equal(await runCustomerEmailWorker(f.input),'idle');
});

test('registration adapter uses separate protected customer route',async()=>{
 let captured;const a=createCustomerFinancialAdapter({client:{async customerFinancial(args){captured=args;return {state:'accepted'};}},binding:{credentialId:'cred',ownerId:'owner',installationId:'device',email:'owner@example.com'},shop:{id:'shop',name:'ARS Distributors'}});
 const j={...job,kind:'registration',sourceId:job.customerId};
 assert.equal(await a.submit(j,{recipient:j.recipient,transportSnapshot:{customerName:'Customer'}},async()=>true),true);
 assert.equal(captured.kind,'customer-registration');assert.equal(captured.body.sourceId,j.customerId);
});

test('quotation adapter routes the exact PDF snapshot through protected customer transport',async()=>{
 let captured;const a=createCustomerFinancialAdapter({client:{async customerFinancial(args){captured=args;return {state:'accepted'};}},binding:{credentialId:'cred',ownerId:'owner',installationId:'device',email:'owner@example.com'},shop:{id:'shop',name:'ARS Distributors'}});
 const j={...job,kind:'quotation',sourceId:'q-1'},snapshot={quotation:{id:'q-1'},attachment:{content:'pdf'}};
 assert.equal(await a.submit(j,{recipient:j.recipient,transportSnapshot:snapshot},async()=>true),true);
 assert.equal(captured.kind,'customer-quotation');assert.equal(captured.body.snapshot,snapshot);
});

test('cheque adapter routes the immutable event through protected customer transport',async()=>{
 let captured;const a=createCustomerFinancialAdapter({client:{async customerFinancial(args){captured=args;return {state:'accepted'};}},binding:{credentialId:'cred',ownerId:'owner',installationId:'device',email:'owner@example.com'},shop:{id:'shop',name:'ARS Distributors'}});
 const j={...job,kind:'cheque-status',sourceId:'event-1'},snapshot={eventId:'event-1',status:'Cleared'};
 assert.equal(await a.submit(j,{recipient:j.recipient,transportSnapshot:snapshot},async()=>true),true);assert.equal(captured.kind,'customer-cheque-status');assert.equal(captured.body.sourceId,'event-1');
});

test('reminder adapter keeps date and category in the protected transport',async()=>{
 let captured;const a=createCustomerFinancialAdapter({client:{async customerFinancial(args){captured=args;return {state:'accepted'};}},binding:{credentialId:'cred',ownerId:'owner',installationId:'device',email:'owner@example.com'},shop:{id:'shop',name:'ARS Distributors'}});
 const j={...job,kind:'overdue-reminder',sourceId:'2026-12-10'},snapshot={kind:j.kind,day:j.sourceId};
 assert.equal(await a.submit(j,{recipient:j.recipient,transportSnapshot:snapshot},async()=>true),true);assert.equal(captured.kind,'customer-overdue-reminder');assert.equal(captured.body.sourceId,j.sourceId);
});

test('statement adapter preserves month and PDF snapshot',async()=>{
 let captured;const a=createCustomerFinancialAdapter({client:{async customerFinancial(args){captured=args;return {state:'accepted'};}},binding:{credentialId:'cred',ownerId:'owner',installationId:'device',email:'owner@example.com'},shop:{id:'shop',name:'ARS Distributors'}});
 const j={...job,kind:'monthly-statement',sourceId:'2026-11'},snapshot={statement:{from:'2026-11-01'},attachment:{content:'pdf'}};
 assert.equal(await a.submit(j,{recipient:j.recipient,transportSnapshot:snapshot},async()=>true),true);assert.equal(captured.kind,'customer-monthly-statement');assert.equal(captured.body.snapshot,snapshot);
});

test('refund transport uses a separate route and exact immutable summary',async()=>{
 let captured;const a=createCustomerFinancialAdapter({client:{async customerFinancial(args){captured=args;return {state:'accepted'};}},binding:{credentialId:'cred',ownerId:'owner',installationId:'device',email:'owner@example.com'},shop:{id:'shop',name:'ARS Distributors'}});
 const j={...job,kind:'refund-payment'},snapshot={eventId:j.sourceId,refundAmount:60,debtCancelled:40};
 assert.equal(await a.submit(j,{recipient:j.recipient,transportSnapshot:snapshot},async()=>true),true);
 assert.equal(captured.kind,'customer-refund-payment');assert.equal(captured.body.sourceId,j.sourceId);assert.equal(captured.body.snapshot,snapshot);
});

test('prepared job from a different customer incarnation cannot reserve or send',async()=>{
 const f=fixture(),prepare=async()=>({...await f.input.prepare(),job:{...job,incarnation:'2026-12-11'}});
 assert.equal(await runCustomerEmailWorker({...f.input,prepare}),'retry');assert.equal(f.send(),0);assert.equal(f.state(),null);
});
