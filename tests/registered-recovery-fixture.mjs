import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {b64url,randomSecret,sha256} from '../cloud/account-broker/google-identity.mjs';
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
async function fixture(t,fresh){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(await readFile(new URL('../cloud/account-broker/migrations/0001_identity.sql',import.meta.url),'utf8'));
 db.exec(await readFile(new URL('../cloud/account-broker/migrations/0002_device_approval.sql',import.meta.url),'utf8'));
 db.exec(await readFile(new URL('../cloud/account-broker/migrations/0003_recovery_envelope.sql',import.meta.url),'utf8'));
 if(!fresh)db.prepare('INSERT INTO business_owners(owner_id,google_subject,email) VALUES(?,?,?)').run('owner-1','registered-subject','owner@example.com');
 const env={PUBLIC_ORIGIN:origin,GOOGLE_CLIENT_ID:clientId,GOOGLE_CLIENT_SECRET:'fixture-only-secret',DB:{prepare(sql){return{bind(...args){return{async first(){return db.prepare(sql).get(...args)??null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return db.prepare(sql).run(...args);}};}};}}};
 const send=(path,opts={},deps={})=>handleRequest(new Request(origin+path,opts),env,{fetchKeys,...deps});
 const post=(path,value)=>send(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
 return {db,send,post,env};
}
async function googleComplete(f,a,extra={}){
 return f.send(a.path,{headers:{Cookie:a.cookie}},{fetchToken:async()=>Response.json({id_token:await sign(claims(a.google.searchParams.get('nonce'),extra))})});
}
async function bootstrapApproval(f,a,owner='owner-1'){
 const code=randomSecret(),revision=f.db.prepare('SELECT revision FROM business_owners WHERE owner_id=?').get(owner).revision;
 f.db.prepare('INSERT INTO device_approval_codes(approval_hash,request_id,owner_id,owner_revision,expires_at) VALUES(?,?,?,?,?)').run(await sha256(code),a.created.requestId,owner,revision,current()+300);
 return code;
}
import {phoneCode} from '../cloud/account-broker/registered-recovery.mjs';
import {createAccountBrokerClient} from '../scripts/account-broker-client.mjs';

export async function registeredFixture(t,{fresh=false}={}){
 const f=await fixture(t,fresh);
 f.db.exec(await readFile(new URL('../cloud/account-broker/migrations/0004_registered_recovery.sql',import.meta.url),'utf8'));
 Object.assign(f.env,{REGISTERED_RECOVERY_TEST:'true',REGISTERED_RECOVERY_KEY:randomSecret()});
 const expectedEmail='owner@example.com',seed='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
 const otp=(offset=0)=>phoneCode(seed,Math.floor(current()/30)+offset);
 function desktop(){
  const records=new Map();
  const client=createAccountBrokerClient({origin,store:{read:async k=>records.get(k),write:async(k,v)=>records.set(k,v)},
   fetcher:(url,options)=>f.send(new URL(url).pathname,options)});
  async function identify(extra={},options={}){
   const {denyFixture,...startOptions}=options;
   const created=await client.start(startOptions);
   await complete(created,extra,denyFixture||!!(extra.sub&&!options.setupEmail));
   return created.requestId;
  }
  async function complete(created,extra={},denyFixture=false){
   const browser=await f.send(new URL(created.authorizationUrl).pathname+new URL(created.authorizationUrl).search);
   const google=new URL(browser.headers.get('Location'));
   const callback=await googleComplete(f,{google,cookie:browser.headers.get('Set-Cookie').split(';')[0],
    path:'/v1/google/callback?state='+google.searchParams.get('state')+'&code=fixture-code'},extra);
   assert.equal(callback.status,denyFixture?403:200);
  }
  return {records,client,identify,complete};
 }
 if(fresh)return {...f,desktop,otp,seed,expectedEmail};
 const first=desktop(),requestId=await first.identify();
 const approvalCode=await bootstrapApproval(f,{created:{requestId}});
 const {deviceId}=await first.client.approve({requestId,approvalCode,expectedEmail});
 async function enroll(keys){
  return first.client.enrollRegistered({expectedEmail,deviceId,seed,otp:await otp(-1),...keys});
 }
 function loseOriginal(){
  first.records.clear();
  f.db.exec('UPDATE authorized_devices SET revoked_at=authorized_at');
 }
 return {...f,desktop,first,enroll,loseOriginal,otp,seed,expectedEmail,deviceId};
}

export async function registeredDrill(payload,keys){
 const {encryptedReplacement}=await import('./encrypted-replacement-fixture.mjs');
 let close;
 try{
  const f=await registeredFixture({after:fn=>{close=fn;}});
  assert.equal((await f.enroll(keys)).enrolled,true);
  f.loseOriginal();
  return await encryptedReplacement(payload,keys,async()=>{
   const pc=f.desktop(),requestId=await pc.identify();
   const result=await pc.client.recoverRegistered({requestId,expectedEmail:f.expectedEmail,otp:await f.otp()});
   assert.equal(await result.check(),true);
   assert.equal(f.db.prepare('SELECT count(*) n FROM authorized_devices WHERE revoked_at IS NULL').get().n,0);
   return result.keys;
  });
 }finally{close?.();}
}
