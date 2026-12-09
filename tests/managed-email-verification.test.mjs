import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {hashInstallationCredential,authorizeMailInstallation} from '../cloud/mail-relay/delivery-ledger.mjs';
import {requestMailVerification,confirmMailVerification} from '../cloud/mail-relay/verification.mjs';
import {handleManagedMail} from '../cloud/mail-relay/worker.mjs';

const token='A'.repeat(43),nextToken='B'.repeat(43),secret='C'.repeat(43);
async function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const name of ['0001_delivery.sql','0002_verification.sql'])sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/'+name,import.meta.url),'utf8'));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-1','owner@example.com',1,1,0,10);
 sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-1','owner-1',1,await hashInstallationCredential(token),'verification',Math.floor(Date.now()/1000)+600,0);
 const sends=[];
 const fetchImpl=async(url,options)=>{const payload=JSON.parse(options.body);sends.push(payload);return {status:201,json:async()=>({messageId:'test-id'})};};
 const args={db,token,secret,apiKey:'test-secret',sender:'notifications@example.com',globalDailyLimit:20,fetchImpl};
 const code=()=>sends.at(-1).textContent.match(/Verification code: (\d{6})/)[1];
 return {sql,db,sends,args,code};
}
test('pre-provisioned owner receives OTP; confirmation atomically rotates credential',async()=>{
 const f=await fixture();
 try{
  const request=await requestMailVerification(f.args);
  assert.equal(request.state,'accepted');assert.deepEqual(f.sends[0].to,[{email:'owner@example.com'}]);
  assert.equal(Object.hasOwn(request,'code'),false);
  assert.equal(f.sql.prepare('SELECT length(digest) n FROM mail_verification_challenges').get().n,64);
  assert.equal(await authorizeMailInstallation(f.db,token,'invoice'),null);
  const confirm={...f.args,challengeId:request.challengeId,code:f.code(),nextToken};
  assert.equal((await confirmMailVerification(confirm)).state,'verified');
  assert.equal(await authorizeMailInstallation(f.db,token,'invoice'),null);
  assert.equal(await authorizeMailInstallation(f.db,token,'owner-verification'),null);
  assert.equal((await authorizeMailInstallation(f.db,nextToken,'invoice')).recipient,'owner@example.com');
  assert.equal((await confirmMailVerification(confirm)).state,'not-confirmed');
  assert.equal(f.sql.prepare('SELECT verified FROM mail_owners').get().verified,1);
 }finally{f.sql.close();}
});
test('five incorrect attempts lock challenge; cooldown prevents repeated sends',async()=>{
 const f=await fixture();
 try{
  const r=await requestMailVerification(f.args);
  assert.equal((await requestMailVerification(f.args)).state,'held-for-review');
  const wrong=f.code()==='000000'?'111111':'000000';
  for(let i=0;i<5;i++)assert.equal((await confirmMailVerification({...f.args,challengeId:r.challengeId,code:wrong,nextToken})).state,'not-confirmed');
  assert.equal((await confirmMailVerification({...f.args,challengeId:r.challengeId,code:f.code(),nextToken})).state,'not-confirmed');
  assert.equal(f.sql.prepare('SELECT attempts FROM mail_verification_challenges').get().attempts,5);
  assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});
test('expired or revoked verification cannot promote installation',async()=>{
 const f=await fixture();
 try{
  const r=await requestMailVerification(f.args);
  const confirm={...f.args,challengeId:r.challengeId,code:f.code(),nextToken};
  f.sql.exec('UPDATE mail_verification_challenges SET requested_at=0,expires_at=1');
  assert.equal((await confirmMailVerification(confirm)).state,'not-confirmed');
  const replacement=await requestMailVerification(f.args);
  assert.equal(replacement.state,'accepted');
  f.sql.exec('UPDATE mail_installations SET revoked=1');
  assert.equal((await confirmMailVerification({...confirm,challengeId:replacement.challengeId,code:f.code()})).state,'not-confirmed');
  assert.equal(f.sql.prepare('SELECT verified FROM mail_owners').get().verified,0);
 }finally{f.sql.close();}
});
test('credential collision rolls back owner verification and challenge confirmation',async()=>{
 const f=await fixture();
 try{
  const r=await requestMailVerification(f.args);
  f.sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('other','owner-1',1,await hashInstallationCredential(nextToken),'verification',9999999999,0);
  assert.equal((await confirmMailVerification({...f.args,challengeId:r.challengeId,code:f.code(),nextToken})).state,'not-confirmed');
  assert.equal(f.sql.prepare('SELECT verified FROM mail_owners').get().verified,0);
  assert.equal(f.sql.prepare('SELECT confirmed_at FROM mail_verification_challenges').get().confirmed_at,null);
  assert.ok(await authorizeMailInstallation(f.db,token,'owner-verification'));
 }finally{f.sql.close();}
});
test('relay disallows arbitrary recipient and unauthenticated verification',async()=>{
 const f=await fixture();
 try{
  const env={DB:f.db,MAIL_RELAY_MODE:'staging',MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'test-secret',MAIL_SENDER:'notifications@example.com',MAIL_GLOBAL_DAILY_LIMIT:'20',MAIL_VERIFICATION_SECRET:secret};
  const call=(path,body,credential=token)=>handleManagedMail(new Request('https://mail.example.com/v1/verification/'+path,{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(body)}),env,{fetchImpl:f.args.fetchImpl});
  assert.equal((await call('request',{email:'other@example.com'})).status,400);
  assert.equal((await call('request',{},nextToken)).status,401);
  assert.equal(f.sends.length,0);
  const status=credential=>handleManagedMail(new Request('https://mail.example.com/v1/installation/status',{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:'{}'}),env,{fetchImpl:f.args.fetchImpl});
  const before=await status(token);assert.equal(before.status,200);
  assert.deepEqual(await before.json(),{state:'authorized',ownerId:'owner-1',installationId:'device-1',email:'owner@example.com',revision:1,expiresAt:f.sql.prepare('SELECT expires_at FROM mail_installations').get().expires_at,scope:'verification'});
  const result=await call('request',{});assert.equal(result.status,200);
  const {challengeId}=await result.json();
  assert.equal((await call('confirm',{challengeId,code:f.code(),nextToken})).status,200);
  assert.equal((await status(token)).status,401);
  const after=await status(nextToken);assert.equal(after.status,200);
  assert.equal((await after.json()).scope,'notifications');
  assert.equal(f.sends.length,1);
 }finally{f.sql.close();}
});
