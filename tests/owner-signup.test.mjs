import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {handleManagedMail} from '../cloud/mail-relay/worker.mjs';
import {createManagedMailClient} from '../scripts/managed-mail-client.mjs';
import {createManagedRegistration} from '../scripts/managed-registration.mjs';
import {authorizeMailInstallation,hashInstallationCredential,reserveMailDelivery} from '../cloud/mail-relay/delivery-ledger.mjs';

const token=()=>randomBytes(32).toString('base64url');
function fixture(t){
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 const migrations=new URL('../cloud/mail-relay/migrations/',import.meta.url);
 for(const n of readdirSync(migrations).filter(s=>s.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(n,migrations),'utf8'));
 sql.exec(readFileSync(new URL('../cloud/mail-relay/staging/reviewed-invoices.sql',import.meta.url),'utf8'));
 const DB={prepare(query){return {bind(...values){return {async first(){return sql.prepare(query).get(...values);}};}};}};
 const env={DB,MAIL_RELAY_MODE:'staging',MAIL_OWNER_SIGNUP_ENABLED:'true',MAIL_VERIFICATION_SECRET:token(),
  MAIL_RATE_LIMIT:{limit:async()=>({success:true})},MAIL_SENDER:'test@example.com',MAIL_GLOBAL_DAILY_LIMIT:'20',BREVO_API_KEY:'fixture'};
 const origin='https://relay.example.invalid',bootstrapId=randomUUID(),sends=[],records=new Map();
 const owner={userId:'test',role:'Super Admin',userCreatedAt:new Date().toISOString(),email:'owner@example.com'};
 const database={database:'hardware_pos_ars',system_identifier:'11',database_oid:'22'};
 const state={lose:false,uncertain:false,live:true};
 const store={
  async read(k){if(!records.has(k))throw Error('missing');return records.get(k);},
  async write(k,v){if(records.has(k))assert.deepEqual(records.get(k),v);records.set(k,structuredClone(v));},
  async listMailRenewalIds(){return [...records.values()].filter(v=>v.kind==='mailrenew').map(v=>v.id);},
  async listMailNext(){return [...records.values()].filter(v=>v.kind==='mailnext');}
 };
 const fetchImpl=async(_,options)=>{
  sends.push(JSON.parse(options.body));
  if(state.uncertain)throw Error('lost provider response');
  return {status:201,json:async()=>({messageId:'fixture'})};
 };
 const fetcher=async(url,options)=>{
  assert.equal(options.redirect,'error');
  const req=new Request(url,{...options,headers:{...options.headers,'cf-connecting-ip':'192.0.2.30'}});
  if(url.endsWith('/customer-invoice/status')&&state.dropInvoiceProbe){
   state.dropInvoiceProbe=false;
   throw Error('lost permission check');
  }
  const isInvoice=url.endsWith('/customer-invoice');
  if(isInvoice)state.submitCount=(state.submitCount||0)+1;
  const response=await handleManagedMail(req,env,{fetchImpl});
  if(isInvoice&&state.loseInvoice)throw Error('lost invoice response');
  if(url.endsWith('/confirm')&&state.lose)throw Error('lost relay response');
  return response;
 };
 const call=async(operation,body,bearer=token())=>{
  const r=await fetcher(origin+'/v1/owner-signup/'+operation,{method:'POST',redirect:'error',headers:{'content-type':'application/json',Authorization:'Bearer '+bearer},body:JSON.stringify(body)});
  return {status:r.status,...await r.json()};
 };
 const client=createManagedMailClient({origin,store,fetcher});
 const registration=createManagedRegistration({origin,bootstrapId,client,store,stillCurrent:async()=>state.live});
 const args={owner,database,consent:true,signup:true};
 return {sql,DB,env,bootstrapId,fetcher,origin,client,registration,sends,records,call,state,args,store,
  code:()=>sends.at(-1).textContent.match(/Verification code: (\d{6})/)[1],
  request:()=>registration.request(args),confirm:(challengeId,code)=>registration.confirm({...args,challengeId,code})};
}
test('fresh desktop verifies a separate address, survives lost confirmation and never obtains delivery permission',async t=>{
 const f=fixture(t);
 f.sql.exec("INSERT INTO mail_owners VALUES('prior','prior@example.com',1,1,1,5)");
 const {challengeId}=await f.request();
 assert.ok(challengeId);
 assert.deepEqual(f.sends[0].to,[{email:f.args.owner.email}]);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_owners').get().n,1);
 assert.equal(f.sql.prepare('SELECT email FROM mail_signup').get().email,null);
 f.state.lose=true;
 assert.deepEqual(await f.confirm(challengeId,f.code()),{state:'verified-staging'});
 assert.deepEqual(await f.registration.inspect(f.args),{state:'verified-staging'});
 assert.deepEqual(await f.request(),{state:'verified-staging'});
 assert.equal(f.sends.length,1);
 assert.equal(f.sql.prepare("SELECT verified FROM mail_owners WHERE owner_id='prior'").get().verified,1);
 const proof=await f.registration.activationProof(f.args);
 assert.equal(proof.installationId,f.bootstrapId);
 const active=f.records.get('mailnext-'+proof.credentialId).token;
 for(const kind of ['invoice','owner-verification','registration-welcome'])assert.equal(await authorizeMailInstallation(f.DB,active,kind),null);
 f.sql.exec('UPDATE mail_installations SET revoked=1');
 assert.equal((await f.registration.inspect(f.args)).state,'not-confirmed');
});
test('one delivery under concurrent requests, generic reply on duplicate, no account replacement',async t=>{
 const f=fixture(t),body={email:'one@example.com',installationId:randomUUID()};
 const results=await Promise.all([f.call('request',body),f.call('request',{...body,installationId:randomUUID()})]);
 assert.equal(f.sends.length,1);
 assert.deepEqual(results.map(x=>x.state),['pending','pending']);
 f.sql.exec("INSERT INTO mail_owners VALUES('prior','prior@example.com',1,1,1,5)");
 assert.equal((await f.call('request',{...body,email:'prior@example.com'})).state,'pending');
 assert.equal(f.sends.length,1);
});
test('no consent, revoked session or changed database cannot enroll',async t=>{
 const f=fixture(t);
 await assert.rejects(f.registration.request({...f.args,consent:false}));
 f.state.live=false;await assert.rejects(f.request());assert.equal(f.records.size,0);
 f.state.live=true;await f.request();
 await assert.rejects(f.registration.request({...f.args,database:{...f.args.database,database_oid:'33'}}));
 assert.equal(f.sends.length,1);
});
test('disabled service, bad origins of trust, unrestricted payloads and invalid recipients cannot send',async t=>{
 const f=fixture(t),body={email:'one@example.com',installationId:randomUUID()};
 delete f.env.MAIL_OWNER_SIGNUP_ENABLED;
 assert.equal((await f.call('request',body)).status,404);
 f.env.MAIL_OWNER_SIGNUP_ENABLED='true';
 for(const value of [{...body,to:'other@example.com'},{...body,email:'a@x.com\nb@x.com'},{...body,installationId:'bad'}])
  assert.equal((await f.call('request',value)).status,409);
 f.env.MAIL_RATE_LIMIT.limit=async()=>({success:false});
 assert.equal((await f.call('request',body)).status,429);
 assert.equal(f.sends.length,0);
});
test('five incorrect codes lock the challenge and expiry is final',async t=>{
 const f=fixture(t),{challengeId}=await f.request(),code=f.code();
 for(let i=0;i<5;i++)assert.equal((await f.confirm(challengeId,code==='000000'?'111111':'000000')).state,'not-confirmed');
 assert.equal((await f.confirm(challengeId,code)).state,'not-confirmed');
 assert.equal(f.sql.prepare('SELECT attempts FROM mail_signup').get().attempts,5);
 f.sql.exec('UPDATE mail_signup SET requested_at=requested_at-65');
 const second=await f.request();
 f.sql.exec('UPDATE mail_signup SET requested_at=requested_at-601');
 assert.equal((await f.confirm(second.challengeId,f.code())).state,'not-confirmed');
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_owners').get().n,0);
});
test('proof binds the mailbox, installation and bootstrap and cannot be reused',async t=>{
 const f=fixture(t),body={email:'one@example.com',installationId:randomUUID()},bearer=token();
 const r=await f.call('request',body,bearer);
 const args={...body,challengeId:r.challengeId,code:f.code(),nextToken:token()};
 assert.equal((await f.call('confirm',args)).status,409);
 for(const variant of [{installationId:randomUUID()},{email:'two@example.com'},{nextToken:bearer}]){
  assert.equal((await f.call('confirm',{...args,...variant},bearer)).status,409);
 }
 assert.equal((await f.call('confirm',args,bearer)).state,'verified');
 assert.equal((await f.call('confirm',args,bearer)).status,409);
});
test('a lost provider reply still consumes shared quota and an actual received code works',async t=>{
 const f=fixture(t);
 f.state.uncertain=true;f.env.MAIL_GLOBAL_DAILY_LIMIT='1';
 const {challengeId}=await f.request();
 await f.call('request',{email:'another@example.com',installationId:randomUUID()});
 assert.equal(f.sends.length,1);
 const legacy=token();
 f.sql.exec("INSERT INTO mail_owners VALUES('legacy','legacy@example.com',1,1,1,5)");
 f.sql.prepare("INSERT INTO mail_installations VALUES('device','legacy',1,?,'notifications',unixepoch()+600,0)").run(await hashInstallationCredential(legacy));
 const auth=await authorizeMailInstallation(f.DB,legacy,'invoice');
 assert.ok(auth);
 assert.equal(await reserveMailDelivery(f.DB,auth,'invoice-1',1),null);
 assert.deepEqual(await f.confirm(challengeId,f.code()),{state:'verified-staging'});
});
test('cooldown keeps the real code usable and a later resend invalidates it',async t=>{
 const f=fixture(t),first=await f.request(),old=f.code();
 assert.deepEqual(await f.request(),first);
 assert.equal(f.sends.length,1);
 f.sql.exec('UPDATE mail_signup SET requested_at=requested_at-70');
 const next=await f.request();
 assert.notEqual(next.challengeId,first.challengeId);
 assert.equal((await f.confirm(first.challengeId,old)).state,'not-confirmed');
 assert.equal((await f.confirm(next.challengeId,f.code())).state,'verified-staging');
 assert.equal([...f.records.values()].filter(r=>r.kind==='mailnext').length,1);
});

async function registeredProof(t){
 const f=fixture(t);
 const {challengeId}=await f.request();
 await f.confirm(challengeId,f.code());
 const binding={...await f.registration.activationProof(f.args),email:f.args.owner.email};
 const bearer=f.records.get('mailnext-'+binding.credentialId).token;
 f.env.MAIL_OWNER_PROOF_RENEWAL_ENABLED='true';
 const due=()=>f.sql.prepare('UPDATE mail_installations SET expires_at=?').run(Math.floor(Date.now()/1000)+7200);
 return {...f,binding,bearer,due};
}
test('renewal rotates an active owner proof only in its final week and cannot unlock delivery',async t=>{
 const f=await registeredProof(t);
 assert.equal((await f.call('renew',{nextToken:token()},f.bearer)).status,409);
 f.due();
 assert.equal((await f.client.renewOwnerProof({...f.binding,email:'other@example.com'})).state,'unavailable');
 const result=await f.client.renewOwnerProof(f.binding);
 assert.equal(result.state,'current');
 assert.ok(result.expiresAt>Math.floor(Date.now()/1000)+29*86400);
 assert.equal((await f.call('status',{},f.bearer)).status,409);
 assert.equal((await f.registration.inspect(f.args)).state,'verified-staging');
 const next=[...f.records.values()].find(v=>v.kind==='mailrenew');
 assert.equal(await authorizeMailInstallation(f.DB,next.token,'invoice'),null);
 assert.equal((await f.call('renew',{nextToken:token()},f.bearer)).status,409);
 f.due();
 assert.equal((await f.client.renewOwnerProof(f.binding)).state,'current');
 assert.equal(f.sends.length,1);
});
test('disabled renewal retains a valid proof and retries the saved successor',async t=>{
 const f=await registeredProof(t);f.due();
 f.env.MAIL_OWNER_PROOF_RENEWAL_ENABLED='false';
 assert.equal((await f.client.renewOwnerProof(f.binding)).state,'due');
 assert.equal((await f.registration.inspect(f.args)).state,'verified-staging');
 f.env.MAIL_OWNER_PROOF_RENEWAL_ENABLED='true';
 assert.equal((await f.client.renewOwnerProof(f.binding)).state,'current');
 assert.equal([...f.records.values()].filter(v=>v.kind==='mailrenew').length,1);
});
for(const statement of ['UPDATE mail_installations SET revoked=1','UPDATE mail_installations SET expires_at=1',
 'UPDATE mail_owners SET enabled=0','UPDATE mail_owners SET revision=2','DROP TRIGGER mail_signup_rotate_proof']){
 test('renewal refuses '+statement,async t=>{
  const f=await registeredProof(t);f.due();f.sql.exec(statement);
  assert.equal((await f.call('renew',{nextToken:token()},f.bearer)).status,409);
  assert.equal(f.sql.prepare('SELECT credential_hash FROM mail_installations').get().credential_hash,await hashInstallationCredential(f.bearer));
 });
}

test('independent invoice review is required, device stays separate and revocation wins',async t=>{
 const f=await registeredProof(t);
 assert.equal((await f.client.invoiceReview(f.binding)).state,'off');
 f.env.MAIL_INVOICE_REVIEW_ENABLED='true';
 assert.equal((await f.client.invoiceReview(f.binding,true)).state,'pending');
 assert.equal((await f.client.invoiceReview(f.binding)).state,'unconfirmed');
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,1);
 f.sql.exec("UPDATE mail_invoice_review SET approval_ref='review-123',approved_at=unixepoch()");
 assert.equal((await f.client.invoiceReview(f.binding)).state,'approved');
 assert.equal(await authorizeMailInstallation(f.DB,f.bearer,'invoice'),null);
 const invoice=[...f.records.values()].find(r=>r.kind==='mailnext'&&r.id!==f.bootstrapId);
 const invoke=async path=>f.fetcher(f.origin+path,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+invoice.token,'Content-Type':'application/json'},body:'{}'});
 assert.equal((await invoke('/v1/recovery/deliver')).status,403);
 assert.equal((await invoke('/v1/customer-notifications/customer-payment-receipt')).status,403);
 f.sql.exec('UPDATE mail_invoice_review SET revoked=1');
 assert.notEqual((await f.client.invoiceReview(f.binding)).state,'approved');
 assert.equal((await f.registration.inspect(f.args)).state,'verified-staging');
 assert.equal(f.sends.length,1);
});

async function replacement(t){
 const f=await registeredProof(t);
 const target=randomUUID(),bootstrap=token(),nextToken=token(),email=f.args.owner.email;
 f.env.MAIL_REVIEWED_MOVE_ENABLED='true';
 const now=Math.floor(Date.now()/1000);
 f.sql.prepare("INSERT INTO mail_owner_move(target_id,source_id,owner_id,owner_revision,approved_at,expires_at,evidence_ref) VALUES(?,?,?,1,?,?,?)")
  .run(target,f.bootstrapId,f.binding.ownerId,now-2,now+600,'independent-review');
 f.sql.exec("UPDATE mail_signup SET requested_at=requested_at-70");
 const request={installationId:target,email};
 const {challengeId}=await f.call('request',request,bootstrap);
 assert.equal(f.sends.length,2);
 return {...f,nextToken,target,finish:()=>f.call('confirm',{...request,challengeId,code:f.code(),nextToken},bootstrap)};
}
test('approved replacement needs an OTP, retains the owner and rotates only the new proof',async t=>{
 const f=await replacement(t);
 assert.equal((await f.call('status',{},f.bearer)).status,200);
 assert.equal((await f.finish()).state,'verified');
 assert.equal((await f.finish()).status,409);
 assert.equal((await f.call('status',{},f.bearer)).status,409);
 assert.equal((await f.call('status',{},f.nextToken)).installationId,f.target);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_owners').get().n,1);
 assert.equal(f.sql.prepare('SELECT owner_id FROM mail_installations WHERE revoked=0').get().owner_id,f.binding.ownerId);
 assert.equal(await authorizeMailInstallation(f.DB,f.nextToken,'invoice'),null);
 f.due();
 const successor=token();
 assert.equal((await f.call('renew',{nextToken:successor},f.nextToken)).state,'rotated');
 assert.equal((await f.call('status',{},successor)).status,200);
});
for(const action of ['cancel','expired','disabled','owner-revised','revoked']){
 test('replacement cannot complete after '+action,async t=>{
  const f=await replacement(t);
  if(action==='cancel')f.sql.exec('UPDATE mail_owner_move SET cancelled=1');
  if(action==='expired')f.sql.exec('UPDATE mail_owner_move SET approved_at=approved_at-1000,expires_at=expires_at-1000');
  if(action==='disabled')f.env.MAIL_REVIEWED_MOVE_ENABLED='false';
  if(action==='owner-revised')f.sql.exec('UPDATE mail_owners SET revision=revision+1');
  if(action==='revoked')f.sql.exec('UPDATE mail_installations SET revoked=1');
  assert.equal((await f.finish()).status,409);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,1);
  assert.equal(f.sql.prepare('SELECT consumed_at FROM mail_owner_move').get().consumed_at,null);
 });
}

test('a reviewed move retires the previous invoice authorization without creating another one',async t=>{
 const f=await replacement(t);
 f.env.MAIL_INVOICE_REVIEW_ENABLED='true';
 assert.equal((await f.client.invoiceReview(f.binding,true)).state,'pending');
 f.sql.exec("UPDATE mail_invoice_review SET approval_ref='operator-123',approved_at=unixepoch()");
 assert.equal((await f.client.invoiceReview(f.binding)).state,'approved');
 assert.equal((await f.finish()).state,'verified');
 assert.equal(f.sql.prepare("SELECT count(*) n FROM mail_installations WHERE scope='notifications' AND revoked=0").get().n,0);
 assert.equal((await f.client.invoiceReview(f.binding)).state,'unavailable');
 assert.equal((await f.call('invoice-review',{deviceId:randomUUID(),nextToken:token()},f.nextToken)).state,'pending');
 assert.equal(f.sql.prepare("SELECT count(*) n FROM mail_installations WHERE scope='notifications' AND revoked=0").get().n,0);
});
test('unreviewed replacement requests stay generic even with the replacement service enabled',async t=>{
 const f=await registeredProof(t);
 f.env.MAIL_REVIEWED_MOVE_ENABLED='true';
 f.sql.exec('UPDATE mail_signup SET requested_at=requested_at-80');
 const reply=await f.call('request',{installationId:randomUUID(),email:f.args.owner.email});
 assert.equal(reply.state,'pending');
 assert.equal(f.sends.length,1);
 assert.equal((await f.call('status',{},f.bearer)).status,200);
});

async function invoiceFixture(t,trusted=false){
 const f=await registeredProof(t);
 Object.assign(f.env,{MAIL_INVOICE_REVIEW_ENABLED:'true',MAIL_CUSTOMER_VERIFICATION_ENABLED:'true',
  MAIL_CUSTOMER_VERIFICATION_SECRET:token(),MAIL_INVOICE_MAILBOX_ENABLED:'true',MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'});
 if(trusted){
  f.env.MAIL_TRUSTED_INVOICE_OWNER=f.binding.email;
  assert.equal((await f.client.invoiceReview(f.binding,true)).state,'approved');
 }else{
 assert.equal((await f.client.invoiceReview(f.binding,true)).state,'pending');
 f.sql.exec("UPDATE mail_invoice_review SET approval_ref='review-123',approved_at=unixepoch()");
 }
 assert.equal((await f.client.invoiceReview(f.binding)).state,'approved');
 const common={credentialId:f.binding.credentialId,expectedOwnerId:f.binding.ownerId,expectedInstallationId:f.binding.installationId,
  expectedEmail:f.binding.email,customerEmail:'customer@example.com',stillCurrent:async()=>true};
 const scope={shopId:'shop',customerId:'buyer',preferenceRevision:randomUUID()};
 const verify=(operation,extra={})=>f.client.customerVerification({...common,...scope,invoiceConsent:true,operation,...extra});
 const inspect=()=>f.client.customerFinancial({...common,operation:'inspect',kind:'customer-invoice',body:{binding:scope}});
 const grants=()=>f.sql.prepare('SELECT kind FROM mail_customer_financial_grants WHERE enabled=1').all().map(r=>r.kind);
 return {...f,common,scope,verify,inspect,grants};
}
test('reviewed invoice device grants only invoice after customer OTP and respects later withdrawal',async t=>{
 const f=await invoiceFixture(t);
 const {state,challengeId}=await f.verify('request');
 assert.equal(state,'accepted');
 assert.deepEqual(f.sends.at(-1).to,[{email:f.common.customerEmail}]);
 assert.match(f.sends.at(-1).textContent,/invoice PDFs/);
 const code=f.code();
 assert.deepEqual(f.grants(),[]);
 assert.notEqual((await f.verify('confirm',{challengeId,code:code==='111111'?'222222':'111111'})).state,'verified');
 assert.deepEqual(f.grants(),[]);
 assert.equal((await f.verify('confirm',{challengeId,code})).state,'verified');
 assert.deepEqual(f.grants(),['customer-invoice']);
 assert.equal((await f.inspect()).state,'authorized');
 assert.notEqual((await f.verify('request',{customerEmail:'changed@example.com'})).state,'accepted');
 const {customerConsentKey}=await import('../cloud/mail-relay/customer-revocation.mjs');
 await f.client.revokeCustomerConsent({...f.common,consentKey:await customerConsentKey(f.scope)});
 assert.notEqual((await f.inspect()).state,'authorized');
 assert.notEqual((await f.verify('request')).state,'accepted');
});
for(const reason of ['disabled','owner revoked','withdrawn','expired','attempts','address changed','stale','unavailable'])test('no invoice permission on '+reason,async t=>{
 const f=await invoiceFixture(t);
 if(reason==='disabled')f.env.MAIL_INVOICE_MAILBOX_ENABLED='false';
 const {state,challengeId}=await f.verify('request');
 if(reason==='disabled'){assert.notEqual(state,'accepted');assert.equal(f.sends.length,1);return;}
 assert.equal(state,'accepted');
 const input={challengeId,code:f.code()};
 if(reason==='owner revoked')f.sql.exec('UPDATE mail_invoice_review SET revoked=1');
 if(reason==='withdrawn')f.sql.exec('INSERT INTO mail_customer_revocations SELECT owner_id,consent_key,unixepoch() FROM mail_invoice_mailbox_requests');
 if(reason==='expired')f.sql.exec('UPDATE mail_customer_approvals SET expires_at=1');
 if(reason==='attempts')f.sql.exec('UPDATE mail_customer_approvals SET attempts=5');
 if(reason==='address changed')input.customerEmail='other@example.com';
 if(reason==='stale')input.stillCurrent=async()=>false;
 if(reason==='unavailable')f.env.MAIL_CUSTOMER_FINANCIAL_ENABLED='false';
 assert.notEqual((await f.verify('confirm',input)).state,'verified');
 assert.deepEqual(f.grants(),[]);
});

test('invoice OTP cooldown cannot strand another customer or replace a manual approval',async t=>{
 const f=await invoiceFixture(t);
 const first=await f.verify('request');
 assert.equal(first.state,'accepted');
 assert.notEqual((await f.verify('request',{customerId:'another'})).state,'accepted');
 assert.equal(f.sql.prepare("SELECT count(*) AS n FROM mail_customer_approvals WHERE customer_id='another'").get().n,0);
 f.sql.exec('UPDATE mail_invoice_mailbox_requests SET requested_at=requested_at-301; UPDATE mail_customer_approvals SET requested_at=requested_at-301');
 const retry=await f.verify('request');
 assert.equal(retry.state,'accepted');
 assert.notEqual(retry.challengeId,first.challengeId);
 assert.equal((await f.verify('confirm',{challengeId:retry.challengeId,code:f.code()})).state,'verified');
 assert.deepEqual(f.grants(),['customer-invoice']);
 f.sql.exec("INSERT INTO mail_customer_approvals(owner_id,owner_revision,shop_id,customer_id,preference_revision,email,enabled) SELECT owner_id,owner_revision,shop_id,'manual',preference_revision,'manual@example.com',1 FROM mail_customer_approvals");
 assert.notEqual((await f.verify('request',{customerId:'manual',customerEmail:'manual@example.com'})).state,'accepted');
});

test('desktop insists on saved invoice evidence and retains a verified challenge before local admission',async t=>{
 const {runManagedCustomerVerification}=await import('../backend/services/managedCustomerVerification.mjs');
 const f=await invoiceFixture(t);
 const row={revision:f.scope.preferenceRevision,email:f.common.customerEmail,incarnation:'2026-12-01',kinds:['invoice'],consent:false};
 let retained,verified=false,inserted=false;
 const db={connect:async()=>db,release(){},query:async sql=>{
  if(sql.startsWith('INSERT INTO ars_customer_email_verification'))inserted=true;
  return {rows:[row]};
 }};
 const guard={retainChallenge:async(s,c)=>{retained=c;return true;},authorizeChallenge:async(s,c)=>c===retained,
  attestVerifiedChallenge:async(s,c)=>{verified=c===retained;return verified;},authorizeConsent:async()=>verified};
 const run=(operation,extra={})=>runManagedCustomerVerification({db,...f.scope,revision:row.revision,operation,client:f.client,binding:f.binding,allowed:()=>true,guard,invoiceOnly:true,...extra});
 assert.equal((await run('request')).state,'held-for-review');
 row.consent=true;row.kinds=['quotation'];
 assert.equal((await run('request')).state,'held-for-review');
 assert.equal(f.sends.length,1);
 row.kinds=['invoice'];
 const result=await run('request');
 assert.equal(result.state,'accepted');
 assert.equal(retained,result.challengeId);
 assert.equal((await run('confirm',{challengeId:randomUUID(),code:f.code()})).state,'held-for-review');
 assert.equal(inserted,false);
 assert.equal((await run('confirm',{challengeId:retained,code:f.code()})).state,'verified');
 assert.ok(verified&&inserted);
 assert.deepEqual(f.grants(),['customer-invoice']);
});

test('trusted business setup survives restart and renews both credentials without another invoice approval',async t=>{
 const f=await registeredProof(t);
 Object.assign(f.env,{MAIL_TRUSTED_INVOICE_OWNER:f.binding.email,MAIL_INVOICE_REVIEW_ENABLED:'true',MAIL_RENEWAL_ENABLED:'true'});
 assert.equal((await f.client.invoiceReview(f.binding)).state,'off');
 assert.equal((await f.client.invoiceReview(f.binding,true)).state,'approved');
 const device=()=>f.sql.prepare('SELECT device_id,approved_at,approval_ref FROM mail_invoice_review').get();
 const before=device();
 assert.match(before.approval_ref,/^trusted-owner-v1:/);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_customer_financial_grants').get().n,0);
 const restarted=createManagedMailClient({origin:f.origin,store:f.store,fetcher:f.fetcher});
 f.due();
 await restarted.renewOwnerProof(f.binding);
 assert.equal((await restarted.invoiceReview(f.binding)).state,'approved');
 assert.deepEqual(device(),before);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations WHERE expires_at>unixepoch()+604800').get().n,2);
 assert.equal(f.sends.length,1);
 f.sql.exec('UPDATE mail_invoice_review SET revoked=1');
 assert.notEqual((await restarted.invoiceReview(f.binding,true)).state,'approved');
 assert.equal(f.sql.prepare("SELECT revoked FROM mail_installations WHERE scope='notifications'").get().revoked,1);
});
for(const variant of ['wrong owner','expired confirmation','no configuration','wildcard'])test('trusted setup refuses '+variant+' and repeated checks stay pending',async t=>{
 const f=await registeredProof(t);
 f.env.MAIL_INVOICE_REVIEW_ENABLED='true';
 if(variant==='wrong owner')f.env.MAIL_TRUSTED_INVOICE_OWNER='another@example.com';
 if(variant==='wildcard')f.env.MAIL_TRUSTED_INVOICE_OWNER='*';
 if(variant==='expired confirmation'){
  f.env.MAIL_TRUSTED_INVOICE_OWNER=f.binding.email;
  f.sql.exec('UPDATE mail_signup SET confirmed_at=unixepoch()-601');
 }
 assert.equal((await f.client.invoiceReview(f.binding,true)).state,'pending');
 f.env.MAIL_TRUSTED_INVOICE_OWNER=f.binding.email;
 assert.equal((await f.client.invoiceReview(f.binding,true)).state,'pending');
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_invoice_review WHERE approved_at IS NULL').get().n,1);
 assert.equal((await f.call('invoice-review',{deviceId:randomUUID(),nextToken:token()},f.bearer)).status,409);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM mail_installations WHERE scope='notifications'").get().n,0);
});
test('trusted device still requires customer consent and a matching fresh customer code',async t=>{
 const f=await invoiceFixture(t,true);
 assert.notEqual((await f.verify('request',{invoiceConsent:false})).state,'accepted');
 assert.deepEqual(f.grants(),[]);
 const {challengeId}=await f.verify('request');
 const code=f.code();
 assert.deepEqual(f.grants(),[]);
 assert.equal((await f.verify('confirm',{challengeId,code})).state,'verified');
 assert.deepEqual(f.grants(),['customer-invoice']);
 assert.equal((await f.inspect()).state,'authorized');
});
test('lost approval reply is recovered only by a live device check',async t=>{
 const f=await registeredProof(t);
 Object.assign(f.env,{MAIL_TRUSTED_INVOICE_OWNER:f.binding.email,MAIL_INVOICE_REVIEW_ENABLED:'true'});
 const client=createManagedMailClient({origin:f.origin,store:f.store,fetcher:async(url,opts)=>{
  const response=await f.fetcher(url,opts);
  if(url.endsWith('/invoice-review'))throw Error('response lost');
  return response;
 }});
 assert.equal((await client.invoiceReview(f.binding,true)).state,'approved');
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_invoice_review').get().n,1);
 assert.equal(f.sends.length,1);
});

async function movedDesktop(t){
 const f=await replacement(t);
 assert.equal((await f.finish()).state,'verified');
 const root=f.records.get('mailnext-'+f.binding.credentialId);
 const ownerId='self_'+f.target;
 const binding={...f.binding,ownerId,installationId:f.target};
 f.records.set('mailnext-'+root.id,{...root,ownerId,installationId:f.target,token:f.nextToken});
 Object.assign(f.env,{MAIL_INVOICE_REVIEW_ENABLED:'true',MAIL_TRUSTED_INVOICE_OWNER:binding.email,
  MAIL_INVOICE_MAILBOX_ENABLED:'true',MAIL_CUSTOMER_VERIFICATION_ENABLED:'true',
  MAIL_CUSTOMER_VERIFICATION_SECRET:token(),MAIL_CUSTOMER_FINANCIAL_ENABLED:'true'});
 const check=()=>f.client.invoiceReview(binding,true);
 const approve=()=>f.sql.exec("UPDATE mail_invoice_review SET approval_ref='reviewed-device',approved_at=unixepoch()");
 return {...f,check,approve,binding,original:f.binding.ownerId};
}

test('replacement needs independent approval, then new customer consent and OTP, retaining ledger identity',async t=>{
 const f=await movedDesktop(t);
 assert.equal((await f.check()).state,'pending');
 assert.equal((await f.check()).state,'pending');
 assert.equal(f.sql.prepare('SELECT approved_at FROM mail_invoice_review').get().approved_at,null);
 assert.equal((await f.call('invoice-review',{deviceId:randomUUID(),nextToken:token()},f.nextToken)).status,409);
 f.approve();
 assert.equal((await f.check()).state,'approved');
 assert.equal(f.sql.prepare("SELECT owner_id FROM mail_installations WHERE scope='notifications'").get().owner_id,f.original);
 const scope={shopId:'test',customerId:'buyer',preferenceRevision:randomUUID()};
 const common={credentialId:f.binding.credentialId,expectedOwnerId:f.binding.ownerId,
   customerEmail:'customer@example.com',expectedInstallationId:f.target,expectedEmail:f.binding.email,stillCurrent:async()=>true};
 const verify=(operation,extra={})=>f.client.customerVerification({...common,...scope,customerEmail:'customer@example.com',invoiceConsent:true,operation,...extra});
 const inspect=()=>f.client.customerFinancial({...common,operation:'inspect',kind:'customer-invoice',body:{binding:scope}});
 assert.notEqual((await verify('request',{invoiceConsent:false})).state,'accepted');
 const {state,challengeId}=await verify('request');
 assert.equal(state,'accepted');
 assert.notEqual((await inspect()).state,'authorized');
 assert.equal((await verify('confirm',{challengeId,code:f.code()})).state,'verified');
 assert.equal((await inspect()).state,'authorized');
 assert.deepEqual(f.sql.prepare('SELECT kind FROM mail_customer_financial_grants WHERE enabled=1').all().map(x=>x.kind),['customer-invoice']);
 f.env.MAIL_REVIEWED_MOVE_ENABLED='false';
 assert.notEqual((await inspect()).state,'authorized');
 f.env.MAIL_REVIEWED_MOVE_ENABLED='true';
 f.sql.exec('UPDATE mail_invoice_review SET revoked=1');
 assert.equal(f.sql.prepare("SELECT revoked FROM mail_installations WHERE scope='notifications'").get().revoked,1);
 assert.notEqual((await inspect()).state,'authorized');
});
for(const change of ['cancelled=1','consumed_at=NULL','owner_revision=2']){
 test('replacement review fails closed on '+change,async t=>{
  const f=await movedDesktop(t);
  assert.equal((await f.check()).state,'pending');
  f.sql.exec('UPDATE mail_owner_move SET '+change);
  assert.throws(f.approve,/Owner review required/);
  assert.notEqual((await f.check()).state,'approved');
 });
}
test('rollback and reapply do not revive old devices or bypass a pending decision',async t=>{
 const f=await movedDesktop(t);
 assert.equal((await f.check()).state,'pending');
 for(const prefix of ['rollback-',''])f.sql.exec(readFileSync(new URL('../cloud/mail-relay/staging/'+prefix+'reviewed-invoices.sql',import.meta.url),'utf8'));
 assert.equal((await f.check()).state,'pending');
 assert.equal((await f.call('status',{},f.bearer)).status,409);
});

async function linkFixture(t){
 const f=await invoiceFixture(t);
 f.env.MAIL_INVOICE_LINKS_ENABLED='true';
 const challengeId=randomUUID();
 const invite=()=>f.verify('invite',{challengeId});
 const url=()=>new URL(f.sends.at(-1).textContent.match(/https:\/\/[^\s]+/)[0]);
 const visit=(method='GET',value=url().hash.slice(1),origin=url().origin)=>handleManagedMail(new Request(url().origin+url().pathname,{
  method,headers:{'cf-connecting-ip':'192.0.2.10',origin,'content-type':'application/json'},
  ...(method==='POST'?{body:JSON.stringify({value})}:{})
 }),f.env);
 return {...f,challengeId,invite,url,visit};
}
test('invoice link has no OTP or attachment, requires a deliberate confirmation and survives a lost reply',async t=>{
 const f=await linkFixture(t);
 assert.equal((await f.invite()).state,'waiting');
 assert.equal((await f.invite()).state,'waiting');
 assert.equal(f.sends.length,2);
 assert.equal(f.sends.at(-1).attachment,undefined);
 assert.doesNotMatch(f.sends.at(-1).textContent,/Verification code|buyer|customer@example/);
 const preview=await f.visit();
 assert.equal(preview.status,200);
 assert.match(preview.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.match(await preview.text(),/Confirm invoice emails/);
 assert.equal((await f.visit('POST',undefined,'https://example.org')).status,403);
 const value=f.url().hash.slice(1);
 assert.notEqual((await f.visit('POST',value.slice(0,-1)+(value.endsWith('a')?'b':'a'))).status,204);
 assert.deepEqual(f.grants(),[]);
 assert.equal((await f.visit('POST')).status,204);
 assert.deepEqual(f.grants(),['customer-invoice']);
 assert.equal((await f.visit('POST')).status,409);
 assert.equal((await f.verify('check-link',{challengeId:f.challengeId})).state,'verified');
 for(const change of [{challengeId:randomUUID()},{customerEmail:'other@example.com'},{preferenceRevision:randomUUID()}]){
  assert.notEqual((await f.verify('check-link',{challengeId:f.challengeId,...change})).state,'verified');
 }
 assert.equal((await f.inspect()).state,'authorized');
});
for(const change of ['off','withdrawn','expired','owner','device','changed address','missing trigger'])test('invoice link refuses '+change,async t=>{
 const f=await linkFixture(t);
 assert.equal((await f.invite()).state,'waiting');
 if(change==='off')f.env.MAIL_INVOICE_LINKS_ENABLED='false';
 if(change==='withdrawn')f.sql.exec('INSERT INTO mail_customer_revocations SELECT owner_id,consent_key,unixepoch() FROM mail_invoice_mailbox_requests');
 if(change==='expired')f.sql.exec('UPDATE mail_customer_approvals SET expires_at=1');
 if(change==='owner')f.sql.exec('UPDATE mail_owners SET enabled=0');
 if(change==='device')f.sql.exec('UPDATE mail_invoice_review SET revoked=1');
 if(change==='changed address')f.sql.exec("UPDATE mail_customer_approvals SET email='changed@example.com'");
 if(change==='missing trigger')f.sql.exec('DROP TRIGGER mail_invoice_mailbox_confirm');
 assert.notEqual((await f.visit('POST')).status,204);
 assert.deepEqual(f.grants(),[]);
});
test('corrected address needs fresh confirmation and cannot replace a live grant',async t=>{
 const f=await linkFixture(t);
 await f.invite();
 const old=f.url().hash.slice(1);
 assert.equal((await f.visit('POST')).status,204);
 const change={preferenceRevision:randomUUID(),challengeId:randomUUID(),customerEmail:'new@example.com'};
 assert.notEqual((await f.verify('invite',change)).state,'waiting');
 assert.deepEqual(f.grants(),['customer-invoice']);
 const {customerConsentKey}=await import('../cloud/mail-relay/customer-revocation.mjs');
 assert.equal((await f.client.revokeCustomerConsent({...f.common,consentKey:await customerConsentKey(f.scope)})).state,'revoked');
 f.sql.exec('UPDATE mail_invoice_mailbox_requests SET requested_at=requested_at-301');
 assert.equal((await f.verify('invite',change)).state,'waiting');
 assert.deepEqual(f.grants(),[]);
 assert.notEqual((await f.visit('POST',old)).status,204);
 assert.equal((await f.visit('POST')).status,204);
 assert.deepEqual(f.grants(),['customer-invoice']);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_customer_revocations').get().n,1);
});

test('phone confirmation allows a first PDF after a lost permission check and a lost submission response is never retried',async t=>{
 const f=await linkFixture(t);
 assert.equal((await f.invite()).state,'waiting');
 assert.equal((await f.visit('POST')).status,204);
 const submit=sourceId=>f.client.customerFinancial({...f.common,operation:'submit',kind:'customer-invoice',
  body:{binding:f.scope,sourceId,shopName:'Test ARS',snapshot:{
   invoice:{id:sourceId,invoiceNumber:sourceId,customerName:'Demo',date:'2026-01-02T10:00:00.000Z',paymentMethod:'Cash',total:500},
   attachment:{content:Buffer.from('%PDF-1.4\n'+' '.repeat(1536)+'\n%%EOF').toString('base64')}
  }}
 });
 f.state.dropInvoiceProbe=true;
 assert.equal((await submit('INV-1')).state,'accepted');
 assert.equal(f.state.dropInvoiceProbe,false);
 assert.equal(f.state.submitCount,1);
 assert.equal(f.sends.length,3);
 f.state.loseInvoice=true;
 assert.equal((await submit('INV-2')).state,'uncertain');
 assert.equal(f.state.submitCount,2);
 assert.equal(f.sends.length,4);
});
