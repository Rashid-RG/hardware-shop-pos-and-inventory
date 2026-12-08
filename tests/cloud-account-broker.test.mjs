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
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(await readFile(new URL('../cloud/account-broker/migrations/0001_identity.sql',import.meta.url),'utf8'));
 db.prepare('INSERT INTO business_owners(owner_id,google_subject,email) VALUES(?,?,?)').run('owner-1','registered-subject','owner@example.com');
 const env={PUBLIC_ORIGIN:origin,GOOGLE_CLIENT_ID:clientId,GOOGLE_CLIENT_SECRET:'fixture-only-secret',DB:{prepare(sql){return{bind(...args){return{async first(){return db.prepare(sql).get(...args)??null;},async run(){return db.prepare(sql).run(...args);}};}};}}};
 const send=(path,opts={},deps={})=>handleRequest(new Request(origin+path,opts),env,{fetchKeys,...deps});
 const post=(path,value)=>send(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
 async function begin(){
  const verifier=randomSecret(),start=await post('/v1/device/start',{deviceChallenge:await sha256(verifier)});
  assert.equal(start.status,201);const created=await start.json();assert.equal(created.recoveryAuthorized,false);
  const url=new URL(created.authorizationUrl),browser=await send(url.pathname+url.search);
  assert.equal(browser.status,302);const google=new URL(browser.headers.get('Location'));
  assert.equal(google.origin,'https://accounts.google.com');assert.equal(google.searchParams.get('code_challenge_method'),'S256');
  const cookie=browser.headers.get('Set-Cookie').split(';')[0],path='/v1/google/callback?state='+google.searchParams.get('state')+'&code=fixture-code';
  return {created,verifier,url,google,cookie,path,status:()=>post('/v1/device/status',{requestId:created.requestId,deviceVerifier:verifier})};
 }
 return {db,send,post,begin};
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
