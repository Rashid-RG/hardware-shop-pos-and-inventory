import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {b64url,randomSecret,sha256,verifyGoogleIdentity} from '../cloud/account-broker/google-identity.mjs';
import {handleRequest} from '../cloud/account-broker/worker.mjs';
const enc=new TextEncoder(),clientId='fixture.apps.googleusercontent.com',origin='https://ars-fixture.example';
const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'fixture-key',alg:'RS256',use:'sig'};
const fetchKeys=async()=>({keys:[jwk]});
const encode=o=>b64url(enc.encode(JSON.stringify(o)));
async function sign(claims,header={alg:'RS256',kid:jwk.kid}){
 const data=encode(header)+'.'+encode(claims);
 return data+'.'+b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,enc.encode(data)));
}
const current=()=>Math.floor(Date.now()/1000);
const claims=(nonce,extra={})=>({iss:'https://accounts.google.com',aud:clientId,nonce,sub:'registered-subject',email:'Owner@example.com',email_verified:true,iat:current(),exp:current()+300,...extra});
test('Google identity requires authentic signature, registered audience, verified email and one-time nonce',async()=>{
 const nonce=randomSecret(),args={clientId,nonce,fetchKeys};
 const good=await sign(claims(nonce));
 assert.deepEqual(await verifyGoogleIdentity(good,args),{subject:'registered-subject',email:'owner@example.com'});
 for(const bad of [{aud:'wrong.apps.googleusercontent.com'},{iss:'https://evil.example'},{nonce:randomSecret()},{email_verified:'true'},{exp:current()-1},{iat:current()-900},{azp:'wrong.apps.googleusercontent.com'},{sub:''}]){
  await assert.rejects(verifyGoogleIdentity(await sign(claims(nonce,bad)),args),/claims rejected/);
 }
 await assert.rejects(verifyGoogleIdentity(await sign(claims(nonce),{alg:'none',kid:jwk.kid}),args),/Unsupported/);
 const [h,p,s]=good.split('.');
 await assert.rejects(verifyGoogleIdentity(h+'.'+encode(claims(nonce,{sub:'different'}))+'.'+s,args),/signature/);
 await assert.rejects(verifyGoogleIdentity(good,{...args,fetchKeys:async()=>({keys:[jwk,jwk]})}),/signing key/);
});
async function fixture(t,initialSql=null,serviceOrigin=origin){
 const origin=serviceOrigin;
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 if(initialSql)db.exec(initialSql);
 db.exec(await readFile(new URL('../cloud/account-broker/migrations/0001_identity.sql',import.meta.url),'utf8'));
 db.exec(await readFile(new URL('../cloud/account-broker/migrations/0002_device_approval.sql',import.meta.url),'utf8'));
 db.exec(await readFile(new URL('../cloud/account-broker/migrations/0003_recovery_envelope.sql',import.meta.url),'utf8'));
 if(!initialSql)db.prepare('INSERT INTO business_owners(owner_id,google_subject,email) VALUES(?,?,?)').run('owner-1','registered-subject','owner@example.com');
 const env={PUBLIC_ORIGIN:origin,GOOGLE_CLIENT_ID:clientId,GOOGLE_CLIENT_SECRET:'fixture-only-secret',DB:{prepare(sql){return{bind(...args){return{async first(){return db.prepare(sql).get(...args)??null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return db.prepare(sql).run(...args);}};}};}}};
 const send=(path,opts={},deps={})=>handleRequest(new Request(origin+path,opts),env,{fetchKeys,...deps});
 const post=(path,value)=>send(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
 async function begin(enrollmentCode){
  const verifier=randomSecret(),start=await post('/v1/device/start',{deviceChallenge:await sha256(verifier),...(enrollmentCode?{enrollmentCode}:{})});
  assert.equal(start.status,201);const created=await start.json();assert.equal(created.recoveryAuthorized,false);
  const url=new URL(created.authorizationUrl),browser=await send(url.pathname+url.search);
  assert.equal(browser.status,302);const google=new URL(browser.headers.get('Location'));
  assert.equal(google.origin,'https://accounts.google.com');assert.equal(google.searchParams.get('code_challenge_method'),'S256');
  const cookie=browser.headers.get('Set-Cookie').split(';')[0],path='/v1/google/callback?state='+google.searchParams.get('state')+'&code=fixture-code';
  return {created,verifier,url,google,cookie,path,status:()=>post('/v1/device/status',{requestId:created.requestId,deviceVerifier:verifier})};
 }
 return {db,send,post,begin,env};
}
test('browser-bound OAuth code exchange allows only pending approval for a pre-enrolled matching subject',async t=>{
 const f=await fixture(t),a=await f.begin();let exchanges=0;
 const exchange=async(url,opts)=>{
  exchanges++;assert.equal(url,'https://oauth2.googleapis.com/token');
  assert.equal(await sha256(opts.body.get('code_verifier')),a.google.searchParams.get('code_challenge'));
  return Response.json({id_token:await sign(claims(a.google.searchParams.get('nonce')))});
 };
 assert.equal((await f.send(a.path,{}, {fetchToken:exchange})).status,400);assert.equal(exchanges,0);
 assert.equal((await f.send(a.url.pathname+a.url.search)).status,400);
 const options={headers:{Cookie:a.cookie}};
 assert.equal((await f.send(a.path,options,{fetchToken:exchange})).status,200);
 assert.equal((await f.send(a.path,options,{fetchToken:exchange})).status,400);assert.equal(exchanges,1);
 assert.deepEqual(await (await a.status()).json(),{status:'pending-approval',recoveryAuthorized:false,deviceAuthorized:false});
 assert.equal((await f.post('/v1/device/status',{requestId:a.created.requestId,deviceVerifier:randomSecret()})).status,404);
 f.db.exec("UPDATE business_owners SET revision=revision+1");
 assert.equal((await (await a.status()).json()).status,'denied');
 const row=f.db.prepare('SELECT nonce,pkce_verifier,browser_hash FROM device_signin_requests').get();
 assert.equal(row.nonce,'');assert.equal(row.pkce_verifier,'');assert.equal(row.browser_hash,null);
});
test('matching email with another Google subject, and expired requests, cannot authorize a device',async t=>{
 const f=await fixture(t),a=await f.begin();
 const response=await f.send(a.path,{headers:{Cookie:a.cookie}},{fetchToken:async()=>Response.json({id_token:await sign(claims(a.google.searchParams.get('nonce'),{sub:'other-subject'}))})});
 assert.equal(response.status,403);assert.equal((await (await a.status()).json()).status,'denied');
 const b=await f.begin();f.db.prepare('UPDATE device_signin_requests SET expires_at=created_at+1,created_at=created_at-1200 WHERE request_id=?').run(b.created.requestId);
 // Explicitly advance the stored expiry into the past.
 f.db.prepare('UPDATE device_signin_requests SET expires_at=created_at+1 WHERE request_id=?').run(b.created.requestId);
 let calls=0;
 assert.equal((await f.send(b.path,{headers:{Cookie:b.cookie}},{fetchToken:async()=>{calls++;throw Error('unexpected');}})).status,400);
 assert.equal(calls,0);assert.equal((await (await b.status()).json()).status,'expired');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM business_owners').get().n,1);
});

async function googleComplete(f,a,extra={}){
 return f.send(a.path,{headers:{Cookie:a.cookie}},{fetchToken:async()=>Response.json({id_token:await sign(claims(a.google.searchParams.get('nonce'),extra))})});
}
async function bootstrapApproval(f,a,owner='owner-1'){
 const code=randomSecret(),revision=f.db.prepare('SELECT revision FROM business_owners WHERE owner_id=?').get(owner).revision;
 f.db.prepare('INSERT INTO device_approval_codes(approval_hash,request_id,owner_id,owner_revision,expires_at) VALUES(?,?,?,?,?)').run(await sha256(code),a.created.requestId,owner,revision,current()+300);
 return code;
}
const redeem=(f,a,code,verifier=a.verifier)=>f.post('/v1/device/approve',{requestId:a.created.requestId,deviceVerifier:verifier,approvalCode:code});
test('one-time enrollment is bound to independently provisioned email, subject and invitation',async t=>{
 const f=await fixture(t),code=randomSecret();
 f.db.prepare('INSERT INTO owner_enrollment_invites(invite_hash,owner_id,email,expires_at) VALUES(?,?,?,?)').run(await sha256(code),'owner-2','new@example.com',current()+600);
 const wrong=await f.begin(code);
 assert.equal((await googleComplete(f,wrong,{sub:'new-subject',email:'wrong@example.com'})).status,403);
 assert.equal(f.db.prepare('SELECT consumed_at FROM owner_enrollment_invites').get().consumed_at,null);
 const a=await f.begin(code);
 assert.equal((await googleComplete(f,a,{sub:'new-subject',email:'new@example.com'})).status,200);
 assert.equal(f.db.prepare("SELECT google_subject FROM business_owners WHERE owner_id='owner-2'").get().google_subject,'new-subject');
 assert.ok(f.db.prepare('SELECT consumed_at FROM owner_enrollment_invites').get().consumed_at);
 assert.equal((await f.post('/v1/device/start',{deviceChallenge:await sha256(randomSecret()),enrollmentCode:code})).status,409);
 assert.equal((await (await a.status()).json()).deviceAuthorized,false);
 const approval=await bootstrapApproval(f,a,'owner-2');
 assert.equal((await redeem(f,a,approval)).status,201);
 assert.equal((await redeem(f,a,approval)).status,403);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM business_owners').get().n,2);
});
test('approval is one-time and device-bound, and revoked issuers cannot authorize new devices',async t=>{
 const f=await fixture(t),a=await f.begin();
 assert.equal((await googleComplete(f,a)).status,200);
 const code=await bootstrapApproval(f,a);
 assert.equal((await redeem(f,a,code,randomSecret())).status,403);
 const first=await redeem(f,a,code);assert.equal(first.status,201);
 const d=await first.json();assert.equal(d.recoveryAuthorized,false);
 assert.equal((await redeem(f,a,code)).status,403);
 assert.equal((await (await a.status()).json()).deviceId,d.deviceId);
 const b=await f.begin();assert.equal((await googleComplete(f,b)).status,200);
 const issue=()=>f.post('/v1/device/issue-approval',{deviceId:d.deviceId,deviceVerifier:a.verifier,requestId:b.created.requestId});
 const issued=await issue();assert.equal(issued.status,201);
 const nextCode=(await issued.json()).approvalCode;
 assert.equal((await issue()).status,403);
 const second=await redeem(f,b,nextCode);assert.equal(second.status,201);
 const e=await second.json();
 const auth={deviceId:d.deviceId,deviceVerifier:a.verifier};
 assert.equal((await f.post('/v1/device/list',{...auth,deviceVerifier:randomSecret()})).status,403);
 assert.equal((await f.post('/v1/device/revoke',{...auth,targetDeviceId:d.deviceId})).status,400);
 assert.deepEqual((await (await f.post('/v1/device/list',auth)).json()).devices.map(x=>x.deviceId),[e.deviceId]);
 const c=await f.begin();assert.equal((await googleComplete(f,c)).status,200);
 const third=await f.post('/v1/device/issue-approval',{deviceId:e.deviceId,deviceVerifier:b.verifier,requestId:c.created.requestId});
 assert.equal(third.status,201);const thirdCode=(await third.json()).approvalCode;
 assert.equal((await f.post('/v1/device/revoke',{deviceId:d.deviceId,deviceVerifier:a.verifier,targetDeviceId:e.deviceId})).status,200);
 assert.equal((await redeem(f,c,thirdCode)).status,403);
 assert.equal((await f.post('/v1/device/check',{deviceId:e.deviceId,deviceVerifier:b.verifier})).status,403);
 f.db.exec('UPDATE business_owners SET revision=revision+1');
 assert.equal((await f.post('/v1/device/check',{deviceId:d.deviceId,deviceVerifier:a.verifier})).status,403);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM authorized_devices').get().n,2);
});

test('client-only recovery envelope authenticates keys and owner and never reveals plaintext to broker',async()=>{
 const {sealRecoveryKeys,openRecoveryKeys,generateRecoveryCode,validateRecoveryEnvelope}=await import('../cloud/account-broker/recovery-envelope.mjs');
 const recoveryCode=generateRecoveryCode(),keys={password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'original-google-drive-id'},ownerId='owner-1';
 const envelope=await sealRecoveryKeys({ownerId,recoveryCode,...keys});
 assert.deepEqual(await openRecoveryKeys(envelope,{ownerId,recoveryCode}),keys);
 assert.notEqual((await sealRecoveryKeys({ownerId,recoveryCode,...keys})).ciphertext,envelope.ciphertext);
 for(const secret of [recoveryCode,...Object.values(keys)])assert.ok(!JSON.stringify(envelope).includes(secret));
 await assert.rejects(openRecoveryKeys(envelope,{ownerId,recoveryCode:generateRecoveryCode()}),/invalid/);
 await assert.rejects(openRecoveryKeys(envelope,{ownerId:'other-owner',recoveryCode}),/owner differs/);
 await assert.rejects(openRecoveryKeys({...envelope,ownerId:'other-owner'},{ownerId:'other-owner',recoveryCode}),/invalid/);
 const mutated=(envelope.ciphertext[0]==='A'?'B':'A')+envelope.ciphertext.slice(1);
 await assert.rejects(openRecoveryKeys({...envelope,ciphertext:mutated},{ownerId,recoveryCode}),/invalid/);
 assert.throws(()=>validateRecoveryEnvelope({...envelope,recoveryCode}),/Invalid recovery envelope/);
 await assert.rejects(sealRecoveryKeys({ownerId,recoveryCode,...keys,salt:keys.password}),/Invalid managed/);
});
test('encrypted recovery envelope is immutable and isolated by current owner and authorized device',async t=>{
 const {sealRecoveryKeys,openRecoveryKeys,generateRecoveryCode}=await import('../cloud/account-broker/recovery-envelope.mjs');
 const f=await fixture(t),a=await f.begin();assert.equal((await googleComplete(f,a)).status,200);
 const first=await (await redeem(f,a,await bootstrapApproval(f,a))).json(),auth={deviceId:first.deviceId,deviceVerifier:a.verifier};
 const code=generateRecoveryCode(),keys={password:'c'.repeat(64),salt:'d'.repeat(64),driveAccountId:'original-drive-account'};
 const envelope=await sealRecoveryKeys({ownerId:'owner-1',recoveryCode:code,...keys});
 assert.equal((await f.post('/v1/recovery/read',auth)).status,403);
 assert.deepEqual(await (await f.post('/v1/recovery/context',auth)).json(),{ownerId:'owner-1',email:'owner@example.com',envelopeExists:false,recoveryAuthorized:false});
 const wrong={...auth,deviceVerifier:randomSecret()};
 assert.equal((await f.post('/v1/recovery/publish',{...wrong,envelope})).status,403);
 assert.equal((await f.post('/v1/recovery/publish',{...auth,envelope:{...envelope,recoveryCode:code}})).status,400);
 const publish=()=>f.post('/v1/recovery/publish',{...auth,envelope});
 const stored=await (await publish()).json();assert.equal(stored.stored,true);
 assert.deepEqual(await (await publish()).json(),stored);
 const other=await sealRecoveryKeys({ownerId:'owner-1',recoveryCode:code,...keys});
 assert.equal((await f.post('/v1/recovery/publish',{...auth,envelope:other})).status,409);
 const b=await f.begin();assert.equal((await googleComplete(f,b)).status,200);
 assert.equal((await f.post('/v1/recovery/read',{deviceId:b.created.requestId,deviceVerifier:b.verifier})).status,403);
 const issued=await (await f.post('/v1/device/issue-approval',{...auth,requestId:b.created.requestId})).json();
 const second=await (await redeem(f,b,issued.approvalCode)).json();
 const secondAuth={deviceId:second.deviceId,deviceVerifier:b.verifier};
 const response=await (await f.post('/v1/recovery/read',secondAuth)).json();
 assert.equal(response.envelopeDigest,stored.envelopeDigest);
 assert.equal(response.recoveryAuthorized,false);
 assert.deepEqual(await openRecoveryKeys(response.envelope,{ownerId:'owner-1',recoveryCode:code}),keys);
 f.db.prepare('INSERT INTO business_owners(owner_id,google_subject,email) VALUES(?,?,?)').run('owner-2','other-subject','other@example.com');
 const c=await f.begin();assert.equal((await googleComplete(f,c,{sub:'other-subject',email:'other@example.com'})).status,200);
 const third=await (await redeem(f,c,await bootstrapApproval(f,c,'owner-2'))).json(),thirdAuth={deviceId:third.deviceId,deviceVerifier:c.verifier};
 assert.deepEqual((await (await f.post('/v1/device/list',thirdAuth)).json()).devices,[]);
 assert.deepEqual((await (await f.post('/v1/device/list',auth)).json()).devices.map(x=>x.deviceId),[second.deviceId]);
 assert.equal((await f.post('/v1/device/revoke',{...thirdAuth,targetDeviceId:second.deviceId})).status,403);
 assert.equal((await f.post('/v1/recovery/read',thirdAuth)).status,403);
 assert.equal((await f.post('/v1/recovery/publish',{...thirdAuth,envelope})).status,403);
 assert.equal((await f.post('/v1/device/revoke',{...auth,targetDeviceId:second.deviceId})).status,200);
 assert.equal((await f.post('/v1/recovery/read',secondAuth)).status,403);
 f.db.exec("UPDATE business_owners SET revision=revision+1 WHERE owner_id='owner-1'");
 assert.equal((await f.post('/v1/recovery/read',auth)).status,403);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owner_recovery_envelopes').get().n,1);
 assert.throws(()=>f.db.exec('DELETE FROM owner_recovery_envelopes'),/removal requires migration/);
 assert.throws(()=>f.db.exec("UPDATE owner_recovery_envelopes SET envelope='corrupt'"),/immutable/);
});

test('desktop client stores credentials before returning approval and retries exact encrypted publication',async t=>{
 const {createAccountBrokerClient}=await import('../scripts/account-broker-client.mjs');
 const {validateAccountCredential}=await import('../scripts/windows-account-credentials.mjs');
 const f=await fixture(t),records=new Map(),requests=[];
 const store={async read(name){if(!records.has(name))throw Error('Missing record');return records.get(name);},async write(name,value){validateAccountCredential(name,value);if(records.has(name))assert.deepEqual(records.get(name),value);else records.set(name,value);return true;}};
 let losePublication=false,readMode='ok';
 const client=createAccountBrokerClient({origin,store,fetcher:async(url,opts)=>{
  const path=new URL(url).pathname;requests.push({path,body:JSON.parse(opts.body)});
  const result=await f.send(path,opts);
  if(path==='/v1/recovery/read'&&readMode!=='ok'){
   if(readMode==='unavailable')return Response.json({error:'offline'},{status:503});
   const payload=await result.json();
   if(readMode==='wrong-digest')payload.envelopeDigest=randomSecret();
   else payload.envelope={...payload.envelope,iv:randomSecret().slice(0,16)};
   return Response.json(payload);
  }
  if(losePublication&&path==='/v1/recovery/publish'){losePublication=false;throw Error('Lost response');}
  return result;
 }});
 const started=await client.start();
 assert.equal(Object.hasOwn(started,'deviceVerifier'),false);
 const pending=records.get('pending-'+started.requestId);
 assert.ok(pending.deviceVerifier);
 const url=new URL(started.authorizationUrl),browser=await f.send(url.pathname+url.search),google=new URL(browser.headers.get('Location'));
 const callback='/v1/google/callback?state='+google.searchParams.get('state')+'&code=fixture-code';
 assert.equal((await f.send(callback,{headers:{Cookie:browser.headers.get('Set-Cookie').split(';')[0]}},{fetchToken:async()=>Response.json({id_token:await sign(claims(google.searchParams.get('nonce')))})})).status,200);
 const code=await bootstrapApproval(f,{created:started});
 await assert.rejects(client.approve({requestId:started.requestId,approvalCode:code,expectedEmail:'wrong@example.com'}),/owner differs/);
 assert.equal([...records.keys()].filter(k=>k.startsWith('device-')).length,0);
 const approved=await client.approve({requestId:started.requestId,expectedEmail:'owner@example.com'});
 assert.equal(Object.hasOwn(approved,'deviceVerifier'),false);
 assert.equal(records.get('device-'+approved.deviceId).deviceVerifier,pending.deviceVerifier);
 const args={deviceId:approved.deviceId,expectedEmail:'owner@example.com'},recoveryCode=randomSecret(),keys={password:'e'.repeat(64),salt:'f'.repeat(64),driveAccountId:'original-drive-account'};
 const envelope=await client.prepareEnvelope({...args,recoveryCode,...keys});
 losePublication=true;
 await assert.rejects(client.publishEnvelope({...args,recoveryCode,envelope}),/Lost response/);
 const saved=records.get('recovery-'+approved.deviceId);
 assert.deepEqual(saved.envelope,envelope);
 for(readMode of ['unavailable','wrong-digest','changed-copy']){
  await assert.rejects(client.retryEnvelopePublication(args));
  assert.deepEqual(records.get('recovery-'+approved.deviceId).envelope,envelope);
 }
 readMode='ok';
 assert.equal((await client.retryEnvelopePublication(args)).readBackVerified,true);
 assert.equal(f.db.prepare('SELECT count(*) n FROM owner_recovery_envelopes').get().n,1);
 assert.deepEqual(await client.recoverKeys({...args,recoveryCode}),keys);
 assert.ok(!JSON.stringify(requests).includes(recoveryCode));
 assert.ok(!JSON.stringify(requests).includes(keys.password));
 await assert.rejects(client.recoverKeys({...args,expectedEmail:'other@example.com',recoveryCode}),/owner differs/);
 assert.throws(()=>validateAccountCredential('../device-'+approved.deviceId,records.get('device-'+approved.deviceId)),/Invalid protected/);
});
test('Windows credential worker uses CurrentUser DPAPI, fixed record names and private pipe input',async()=>{
 const worker=await readFile(new URL('../scripts/windows-account-credential.ps1',import.meta.url),'utf8');
 const adapter=await readFile(new URL('../scripts/windows-account-credentials.mjs',import.meta.url),'utf8');
 assert.match(worker,/DataProtectionScope\]::CurrentUser/);
 assert.match(worker,/FileMode\]::CreateNew/);
 assert.match(worker,/Console\]::In.Read/);
 assert.match(worker,/-Store Account/);
 assert.match(adapter,/child.stdin.end\(input\)/);
 assert.match(adapter,/'-Record',name\]/);
});

test('public Worker edge gate refuses unconfigured, throttled and invalid requests before database access',async()=>{
 const {default:worker}=await import('../cloud/account-broker/worker.mjs');
 let databaseCalls=0,overallCalls=0,sensitiveCalls=0;
 const env={PUBLIC_ORIGIN:origin,GOOGLE_CLIENT_ID:clientId,GOOGLE_CLIENT_SECRET:'fixture-only-secret',DB:{prepare(){databaseCalls++;throw Error('Unexpected database access');}},REQUEST_LIMIT:{async limit({key}){overallCalls++;assert.match(key,/^[A-Za-z0-9_-]{43}$/);return {success:true};}},SENSITIVE_LIMIT:{async limit(){sensitiveCalls++;return {success:false};}}};
 const request=(path,ip='192.0.2.1')=>new Request(origin+path,{method:'POST',headers:{'CF-Connecting-IP':ip,'Content-Type':'application/json'},body:'{}'});
 assert.equal((await worker.fetch(request('/v1/device/start'),{...env,REQUEST_LIMIT:undefined})).status,503);
 assert.equal((await worker.fetch(request('/v1/device/start','invalid'),env)).status,503);
 assert.equal((await worker.fetch(request('/v1/device/start'),env)).status,429);
 assert.equal(overallCalls,1);assert.equal(sensitiveCalls,1);
 assert.equal((await worker.fetch(request('/v1/device/status'),{...env,REQUEST_LIMIT:{async limit(){return {success:false};}}})).status,429);
 assert.equal((await worker.fetch(request('/v1/device/status'),{...env,REQUEST_LIMIT:{async limit(){throw Error('Unavailable');}}})).status,503);
 assert.equal((await worker.fetch(request('/v1/unknown'),env)).status,404);
 assert.equal(databaseCalls,0);
 // A permitted polling request reaches the existing request validation.
 assert.equal((await worker.fetch(request('/v1/device/status'),env)).status,400);
 assert.equal(sensitiveCalls,1);assert.equal(databaseCalls,0);
});

test('callback gives fixed diagnostic categories without exposing provider response or identity',async t=>{
 const f=await fixture(t);
 const a=await f.begin();
 const bad=await f.send(a.path,{headers:{Cookie:a.cookie}},{fetchToken:async()=>Response.json({error:'invalid_client',error_description:'private-provider-detail'},{status:401})});
 assert.equal(bad.status,403);
 const message=await bad.text();
 assert.match(message,/ARS-TOKEN-INVALID-CLIENT/);
 assert.doesNotMatch(message,/private-provider-detail|fixture-only-secret/);
 const code=randomSecret();
 f.db.prepare('INSERT INTO owner_enrollment_invites(invite_hash,owner_id,email,expires_at) VALUES(?,?,?,?)').run(await sha256(code),'diagnostic-owner','test@example.com',current()+600);
 const b=await f.begin(code);
 const mismatch=await googleComplete(f,b,{sub:'another-subject',email:'different@example.com'});
 assert.equal(mismatch.status,403);
 const text=await mismatch.text();
 assert.match(text,/ARS-ENROLLMENT-EMAIL-MISMATCH/);
 assert.doesNotMatch(text,/different@example.com|test@example.com|another-subject/);
 assert.equal(f.db.prepare('SELECT consumed_at FROM owner_enrollment_invites').get().consumed_at,null);
 assert.equal((await (await b.status()).json()).status,'denied');
});

test('Google token and signing-key requests support older Workers redirect handling without following redirects',async t=>{
 const f=await fixture(t),a=await f.begin();
 let calls=0;
 const response=await f.send(a.path,{headers:{Cookie:a.cookie}},{fetchToken:async(url,options)=>{
  calls++;
  assert.equal(url,'https://oauth2.googleapis.com/token');
  assert.equal(options.redirect,'manual');
  return new Response(null,{status:302,headers:{Location:'https://unexpected.example/'}});
 }});
 assert.equal(response.status,403);
 assert.match(await response.text(),/ARS-TOKEN-REDIRECT-BLOCKED/);
 assert.equal(calls,1);
 assert.equal((await (await a.status()).json()).status,'denied');
 const {googlePublicKeys}=await import('../cloud/account-broker/google-identity.mjs');
 const originalFetch=globalThis.fetch;
 try{
  globalThis.fetch=async function(url,options){
   assert.equal(this,globalThis);
   assert.equal(url,'https://www.googleapis.com/oauth2/v3/certs');
   assert.equal(options.redirect,'manual');
   return new Response(null,{status:302,headers:{Location:'https://unexpected.example/'}});
  };
  await assert.rejects(googlePublicKeys(),/Google signing keys unavailable/);
 }finally{globalThis.fetch=originalFetch;}
});

test('public Worker permits authorized recovery reads and applies sensitive throttling',async t=>{
 const f=await fixture(t),a=await f.begin();
 assert.equal((await googleComplete(f,a)).status,200);
 const first=await (await redeem(f,a,await bootstrapApproval(f,a))).json();
 const auth={deviceId:first.deviceId,deviceVerifier:a.verifier};
 const {default:worker}=await import('../cloud/account-broker/worker.mjs');
 const {sealRecoveryKeys,generateRecoveryCode}=await import('../cloud/account-broker/recovery-envelope.mjs');
 let sensitiveCalls=0;
 const env={...f.env,REQUEST_LIMIT:{async limit(){return {success:true};}},SENSITIVE_LIMIT:{async limit(){sensitiveCalls++;return {success:true};}}};
 const post=(path,body,bindings=env)=>worker.fetch(new Request(origin+path,{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/json'},body:JSON.stringify(body)}),bindings);
 assert.equal((await post('/v1/recovery/read',auth)).status,403);
 const envelope=await sealRecoveryKeys({ownerId:'owner-1',recoveryCode:generateRecoveryCode(),password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'fixture-drive'});
 const stored=await (await post('/v1/recovery/publish',{...auth,envelope})).json();
 assert.equal(stored.stored,true);
 const read=await post('/v1/recovery/read',auth);
 assert.equal(read.status,200);
 assert.deepEqual(await read.json(),{envelope,envelopeDigest:stored.envelopeDigest,recoveryAuthorized:false});
 assert.equal((await post('/v1/recovery/read',{...auth,deviceVerifier:randomSecret()})).status,403);
 assert.equal(sensitiveCalls,4);
 assert.equal((await post('/v1/recovery/read',auth,{...env,SENSITIVE_LIMIT:{async limit(){return {success:false};}}})).status,429);
});

test('isolated recovery service hands keys to a second approved PC only, without authorizing restore',async t=>{
 const {default:service}=await import('../cloud/production/recovery.mjs');
 const {firstMigration}=await import('../cloud/production/prepare.mjs');
 const {createAccountBrokerClient}=await import('../scripts/account-broker-client.mjs');
 const {validateAccountCredential}=await import('../scripts/windows-account-credentials.mjs');
 const role='account-recovery',id=crypto.randomUUID(),expectedEmail='owner@example.com';
 const {desktopRecoveryProfile}=await import('../scripts/desktop-recovery-profile.mjs');
 const desktopEnv={ARS_ACCOUNT_BROKER_ENABLED:'true',ARS_LISTEN_HOST:'127.0.0.1'};
 const profile=desktopRecoveryProfile({arsWindowsRecoveryProtocol:'production-recovery-v1',arsProductionWorkersSubdomain:'fixture'},desktopEnv);
 const origin=profile.origin;
 const f=await fixture(t,firstMigration(role,origin,id,'fixture'),origin);
 const limit={limit:async()=>({success:true})};
 const env={...f.env,WORKERS_SUBDOMAIN:'fixture',SERVICE_ID:id,SERVICE_ROLE:role,PRODUCTION_ENABLED:'true',REQUEST_LIMIT:limit,SENSITIVE_LIMIT:limit};
 const requests=[];
 const send=async(url,options={})=>{
  const headers=new Headers(options.headers);
  headers.set('CF-Connecting-IP','192.0.2.1');
  if(options.body)requests.push(options.body);
  const response=await service.fetch(new Request(url,{...options,headers}),env);
  if(response.ok)assert.equal((await response.clone().json()).recoveryAuthorized,false);
  return response;
 };
 function desktop(){
  const records=new Map();
  const store={read:async name=>records.get(name),write:async(name,value)=>{
   validateAccountCredential(name,value);
   assert.ok(!records.has(name));records.set(name,structuredClone(value));return true;
  }};
  return createAccountBrokerClient({origin,store,fetcher:send,allowed:profile.allowed});
 }
 const first=desktop(),second=desktop();
 desktopEnv.ARS_ACCOUNT_BROKER_ORIGIN='https://test.example';
 await assert.rejects(first.start(),/service changed/);
 assert.equal(requests.length,0);
 delete desktopEnv.ARS_ACCOUNT_BROKER_ORIGIN;
 await assert.rejects(first.start());
 f.db.exec('UPDATE ars_production_binding SET enabled=1');
 env.SERVICE_ID=crypto.randomUUID();
 await assert.rejects(first.start());
 env.SERVICE_ID=id;
 assert.equal(f.db.prepare('SELECT count(*) n FROM device_signin_requests').get().n,0);
 const {inviteFirstOwner,approveFirstDevice}=await import('../cloud/production/operator.mjs');
 const invitation=randomSecret(),ownerId='owner-1';
 assert.equal(f.db.prepare(inviteFirstOwner).get(await sha256(invitation),ownerId,expectedEmail,origin,id).owner_id,ownerId);
 async function identify(client,enrollmentCode){
  const start=await client.start({enrollmentCode});
  const browser=await send(start.authorizationUrl);
  assert.equal(browser.status,302);
  const google=new URL(browser.headers.get('Location'));
  assert.equal(google.searchParams.get('redirect_uri'),origin+'/v1/google/callback');
  // Simulate only Google's network exchange with the signed test identity.
  const result=await googleComplete(f,{google,cookie:browser.headers.get('Set-Cookie').split(';')[0],
   path:'/v1/google/callback?state='+google.searchParams.get('state')+'&code=fixture-code'});
  assert.equal(result.status,200);
  assert.equal((await client.status(start.requestId)).status,'pending-approval');
  return start;
 }
 const a=await identify(first,invitation);
 const initial=randomSecret(),digest=await sha256(initial);
 const review=(requestId,email)=>f.db.prepare(approveFirstDevice).get(digest,requestId,ownerId,email,origin,id);
 assert.equal(review(a.requestId,'wrong@example.com'),undefined);
 assert.equal(review(a.requestId,expectedEmail).request_id,a.requestId);
 const primary=await first.approve({requestId:a.requestId,expectedEmail,approvalCode:initial});
 const credentials={deviceId:primary.deviceId,expectedEmail},recoveryCode=randomSecret();
 const keys={password:'a'.repeat(64),salt:'b'.repeat(64),driveAccountId:'sample-drive-account'};
 const envelope=await first.prepareEnvelope({...credentials,...keys,recoveryCode});
 assert.equal((await first.publishEnvelope({...credentials,envelope,recoveryCode})).readBackVerified,true);
 const {requestId}=await identify(second);
 assert.equal(review(requestId,expectedEmail),undefined);
 await assert.rejects(second.approve({requestId,expectedEmail}));
 const {approvalCode}=await first.issueApproval({...credentials,requestId});
 const {deviceId}=await second.approve({requestId,expectedEmail,approvalCode});
 await assert.rejects(second.recoverKeys({deviceId,expectedEmail,recoveryCode:randomSecret()}));
 assert.deepEqual(await second.recoverKeys({deviceId,expectedEmail,recoveryCode}),keys);
 for(const privateValue of [...Object.values(keys),recoveryCode])assert.ok(!requests.join('').includes(privateValue));
 if(process.env.ARS_ENCRYPTED_REPLACEMENT_CI==='1'){
  const {encryptedReplacement}=await import('./encrypted-replacement-fixture.mjs');
  const fixture=Buffer.from('synthetic replacement archive'.repeat(4096));
  await encryptedReplacement(fixture,keys,()=>second.recoverKeys({deviceId,expectedEmail,recoveryCode}));
 }
 const listed=await first.listOtherDevices(credentials);
 assert.deepEqual(listed.devices.map(d=>d.deviceId),[deviceId]);
 assert.deepEqual(Object.keys(listed.devices[0]).sort(),['authorizedAt','deviceId','expiresAt']);
 assert.equal(listed.more,false);
 await assert.rejects(first.listOtherDevices({...credentials,expectedEmail:'other@example.com'}));
 const revoke={...credentials,targetDeviceId:deviceId,stillCurrent:async()=>true};
 await assert.rejects(first.revokeDevice({...revoke,targetDeviceId:primary.deviceId}));
 await assert.rejects(first.revokeDevice({...revoke,expectedEmail:'other@example.com'}));
 await assert.rejects(first.revokeDevice({...revoke,stillCurrent:async()=>false}));
 assert.deepEqual(await second.recoverKeys({deviceId,expectedEmail,recoveryCode}),keys);
 if(process.env.ARS_DESKTOP_UI_CI==='1'){
  const {recoveryDesktop}=await import('./ui/desktop-services.mjs');
  await recoveryDesktop({first,second,credentials,deviceId,expectedEmail,recoveryCode,keys});
 }else assert.deepEqual(await first.revokeDevice(revoke),{revoked:true,targetDeviceId:deviceId});
 await assert.rejects(second.recoverKeys({deviceId,expectedEmail,recoveryCode}));
 assert.deepEqual(await first.listOtherDevices(credentials),{devices:[],more:false});
 await assert.rejects(second.listOtherDevices({deviceId,expectedEmail}));
 await assert.rejects(second.revokeDevice({deviceId,expectedEmail,targetDeviceId:primary.deviceId,stillCurrent:async()=>true}));
 assert.deepEqual(await first.recoverKeys({...credentials,recoveryCode}),keys);
 f.db.exec('UPDATE ars_production_binding SET enabled=0');
 await assert.rejects(first.inspectDevice(credentials));
});

test('a changed local business owner cannot persist a delayed Google sign-in request',async()=>{
 const {createAccountBrokerClient}=await import('../scripts/account-broker-client.mjs');
 let current=true,requests=0,writes=0;
 const store={read:async()=>null,write:async()=>{writes++;}};
 const client=createAccountBrokerClient({origin,store,stillCurrent:async()=>current,fetcher:async()=>{
  requests++;current=false;
  return Response.json({recoveryAuthorized:false,requestId:crypto.randomUUID(),expiresAt:Math.floor(Date.now()/1000)+300,
   authorizationUrl:origin+'/v1/google/authorize?state='+randomSecret()});
 }});
 await assert.rejects(client.start(),/owner changed/);
 await assert.rejects(client.start(),/owner changed/);
 assert.equal(requests,1);
 assert.equal(writes,0);
});
