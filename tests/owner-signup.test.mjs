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
  const response=await handleManagedMail(req,env,{fetchImpl});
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
 return {sql,DB,env,bootstrapId,client,registration,sends,records,call,state,args,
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
