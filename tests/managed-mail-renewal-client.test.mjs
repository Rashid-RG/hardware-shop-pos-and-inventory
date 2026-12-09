import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes,randomUUID} from 'node:crypto';
import {hashInstallationCredential,reserveMailDelivery,authorizeMailInstallation} from '../cloud/mail-relay/delivery-ledger.mjs';
import {handleManagedMail} from '../cloud/mail-relay/worker.mjs';
import {createManagedMailClient} from '../scripts/managed-mail-client.mjs';
import {renewalRecordId} from '../scripts/managed-mail-renewal-client.mjs';
const token=()=>randomBytes(32).toString('base64url');
async function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/0001_delivery.sql',import.meta.url),'utf8'));
 const DB={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 const origin='https://mail.example.com',id=randomUUID();
 const root={schema:1,kind:'mailnext',id,challengeId:id,origin,ownerId:'owner-1',installationId:'device-1',email:'owner@example.com',token:token()};
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run(root.ownerId,root.email,1,1,1,10);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run(root.installationId,root.ownerId,1,await hashInstallationCredential(root.token),'notifications',Math.floor(Date.now()/1000)+3600,0);
 const records=new Map([['mailnext-'+id,root]]);
 let rotates=0,sends=0,lost=false,offline=false,blocked=false,failWrite=false;
 const env={DB,MAIL_RELAY_MODE:'staging',MAIL_RENEWAL_ENABLED:'true',MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'fixture',MAIL_SENDER:'notifications@example.com',MAIL_GLOBAL_DAILY_LIMIT:'20'};
 const store={async read(name){if(!records.has(name))throw Error('Missing');return structuredClone(records.get(name));},async write(name,r){if(failWrite||records.has(name))throw Error('Immutable storage unavailable');records.set(name,structuredClone(r));},async listMailRenewalIds(){return [...records.keys()].filter(n=>n.startsWith('mailrenew-')).map(n=>n.slice(10));}};
 const fetcher=async(url,opts)=>{
  if(offline)throw Error('Offline');
  const headers=new Headers(opts.headers);headers.set('CF-Connecting-IP','192.0.2.1');
  const renewal=url.endsWith('/renew');
  if(renewal){rotates++;assert.equal(records.get('mailrenew-'+renewalRecordId(id,1))?.token,JSON.parse(opts.body).nextToken);}
  const result=await handleManagedMail(new Request(url,{...opts,headers}),env,{fetchImpl:async()=>{sends++;return {status:201,json:async()=>({messageId:'fixture'})};}});
  if(renewal&&lost)throw Error('Response lost');
  return result;
 };
 const client=(renewalEnabled=true)=>createManagedMailClient({origin,store,fetcher,renewalEnabled,renewalAllowed:()=>!blocked});
 return {sql,DB,root,records,env,client,stats:()=>({rotates,sends}),lose:()=>{lost=true;},offline:()=>{offline=true;},stop:()=>{blocked=true;},fail:()=>{failWrite=true;}};
}
test('automatic renewal retains successor before rotating and reconciles lost response after restart',async()=>{
 const f=await fixture();try{
  const auth=await authorizeMailInstallation(f.DB,f.root.token,'invoice');
  assert.ok(await reserveMailDelivery(f.DB,auth,'old-invoice',20));
  f.lose();
  const inspect=async client=>client.inspectCredential(f.root.id,f.root.email);
  assert.equal((await inspect(f.client())).state,'authorized');
  assert.equal((await inspect(f.client(false))).state,'authorized');
  assert.deepEqual(f.stats(),{rotates:1,sends:0});
  assert.equal(await authorizeMailInstallation(f.DB,f.root.token,'invoice'),null);
  const successor=f.records.get('mailrenew-'+renewalRecordId(f.root.id,1));
  const updated=await authorizeMailInstallation(f.DB,successor.token,'invoice');
  assert.equal(updated.installationId,auth.installationId);
  assert.equal(await reserveMailDelivery(f.DB,updated,'old-invoice',20),null);
  const result=await f.client(false).submitNotification({credentialId:f.root.id,expectedEmail:f.root.email,kind:'registration-welcome',snapshot:{name:'Owner'}});
  assert.equal(result.state,'accepted');
  assert.deepEqual(f.stats(),{rotates:1,sends:1});
 }finally{f.sql.close();}
});
test('disabled relay renewal leaves verified old credential usable, retries exact successor',async()=>{
 const f=await fixture();try{
  f.env.MAIL_RENEWAL_ENABLED='false';
  assert.equal((await f.client().inspectCredential(f.root.id,f.root.email)).state,'authorized');
  const next=f.records.get('mailrenew-'+renewalRecordId(f.root.id,1)).token;
  assert.ok(await authorizeMailInstallation(f.DB,f.root.token,'invoice'));
  f.env.MAIL_RENEWAL_ENABLED='true';
  assert.equal((await f.client().inspectCredential(f.root.id,f.root.email)).state,'authorized');
  assert.equal(f.records.get('mailrenew-'+renewalRecordId(f.root.id,1)).token,next);
  assert.deepEqual(f.stats(),{rotates:2,sends:0});
 }finally{f.sql.close();}
});
test('protected storage failure, changed admission, and offline status prevent rotation',async()=>{
 for(const action of ['fail','offline','stop']){
  const f=await fixture();try{
   f[action]();
   const p=f.client().inspectCredential(f.root.id,f.root.email);
   if(action==='fail')await assert.rejects(p,/storage unavailable/);else assert.equal((await p).state,'unavailable');
   assert.deepEqual(f.stats(),{rotates:0,sends:0});
   assert.ok(await authorizeMailInstallation(f.DB,f.root.token,'invoice'));
  }finally{f.sql.close();}
 }
});
test('expired credentials never renew; far-from-expiry credentials need no new record',async()=>{
 for(const expires of [1,Math.floor(Date.now()/1000)+20*86400]){
  const f=await fixture();try{
   f.sql.prepare('UPDATE mail_installations SET expires_at=?').run(expires);
   const state=(await f.client().inspectCredential(f.root.id,f.root.email)).state;
   assert.equal(state,expires===1?'unavailable':'authorized');
   assert.equal(f.records.size,1);
   assert.deepEqual(f.stats(),{rotates:0,sends:0});
  }finally{f.sql.close();}
 }
});
