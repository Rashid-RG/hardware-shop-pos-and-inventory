import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {issueMailEnrollmentInvite,redeemMailEnrollmentInvite} from '../cloud/mail-relay/enrollment.mjs';
import {authorizeMailInstallation,hashInstallationCredential} from '../cloud/mail-relay/delivery-ledger.mjs';
import {handleManagedMail} from '../cloud/mail-relay/worker.mjs';
import {createManagedMailClient} from '../scripts/managed-mail-client.mjs';
import {enrollManagedInstallation} from "../scripts/managed-mail-enrollment.mjs";
import {createManagedRegistration} from "../scripts/managed-registration.mjs";
const token=()=>randomBytes(32).toString('base64url');
const owner={ownerId:'owner-1',expectedEmail:'owner@example.com'};
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const name of ['0001_delivery.sql','0002_verification.sql','0003_enrollment.sql'])sql.exec(readFileSync(new URL('../cloud/mail-relay/migrations/'+name,import.meta.url),'utf8'));
 const DB={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args);}};}};}};
 sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run(owner.ownerId,owner.expectedEmail,1,1,0,10);
 const env={DB,MAIL_RELAY_MODE:'staging',MAIL_RATE_LIMIT:{limit:async()=>({success:true})},BREVO_API_KEY:'fixture',MAIL_SENDER:'notifications@example.com',MAIL_GLOBAL_DAILY_LIMIT:'20'};
 const fetcher=async(url,opts)=>{const headers=new Headers(opts.headers);headers.set('CF-Connecting-IP','192.0.2.1');return handleManagedMail(new Request(url,{...opts,headers}),env,{fetchImpl:async()=>{throw Error('Enrollment must not send mail');}});};
 return {sql,DB,env,fetcher};
}
test('issuance requires an approved owner and never stores raw invitation',async()=>{
 const f=fixture();try{
  await assert.rejects(issueMailEnrollmentInvite(f.DB,{...owner,expectedEmail:'other@example.com'}));
  await assert.rejects(issueMailEnrollmentInvite(f.DB,{...owner,ownerId:'missing'}));
  const invite=await issueMailEnrollmentInvite(f.DB,owner);
  assert.equal(invite.email,owner.expectedEmail);
  assert.notEqual(f.sql.prepare('SELECT invite_hash FROM mail_enrollment_invites').get().invite_hash,invite.invite);
  await assert.rejects(issueMailEnrollmentInvite(f.DB,owner));
 }finally{f.sql.close();}
});
test('one invitation can authorize exactly one verification-only installation',async()=>{
 const f=fixture();try{
  const invite=await issueMailEnrollmentInvite(f.DB,owner),a=token(),b=token();
  const results=await Promise.all([a,b].map(bootstrapToken=>redeemMailEnrollmentInvite(f.DB,{invite:invite.invite,bootstrapToken})));
  assert.equal(results.filter(r=>r.state==='enrolled').length,1);
  const winner=results[0].state==='enrolled'?a:b;
  assert.ok(await authorizeMailInstallation(f.DB,winner,'owner-verification'));
  assert.equal(await authorizeMailInstallation(f.DB,winner,'invoice'),null);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,1);
  assert.equal((await redeemMailEnrollmentInvite(f.DB,{invite:invite.invite,bootstrapToken:winner})).state,'not-confirmed');
 }finally{f.sql.close();}
});
test('expiry, revocation and changed owner binding prevent redemption',async()=>{
 for(const change of ['UPDATE mail_enrollment_invites SET issued_at=1,expires_at=2','UPDATE mail_enrollment_invites SET revoked=1','UPDATE mail_owners SET revision=2','UPDATE mail_owners SET email=\'other@example.com\'','UPDATE mail_owners SET enabled=0','UPDATE mail_owners SET verified=1']){
  const f=fixture();try{
   const invite=await issueMailEnrollmentInvite(f.DB,owner);f.sql.exec(change);
   assert.equal((await redeemMailEnrollmentInvite(f.DB,{invite:invite.invite,bootstrapToken:token()})).state,'not-confirmed');
   assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,0);
   assert.equal(f.sql.prepare('SELECT redeemed_at FROM mail_enrollment_invites').get().redeemed_at,null);
  }finally{f.sql.close();}
 }
});
test('credential collision rolls back consumption and cannot overwrite another installation',async()=>{
 const f=fixture();try{
  const invite=await issueMailEnrollmentInvite(f.DB,owner),existing=token();
  f.sql.prepare('INSERT INTO mail_owners VALUES (?,?,?,?,?,?)').run('owner-2','second@example.com',1,1,0,10);
  f.sql.prepare('INSERT INTO mail_installations VALUES (?,?,?,?,?,?,?)').run('device-2','owner-2',1,await hashInstallationCredential(existing),'verification',9999999999,0);
  assert.equal((await redeemMailEnrollmentInvite(f.DB,{invite:invite.invite,bootstrapToken:existing})).state,'not-confirmed');
  assert.equal(f.sql.prepare('SELECT redeemed_at FROM mail_enrollment_invites').get().redeemed_at,null);
  assert.equal((await redeemMailEnrollmentInvite(f.DB,{invite:invite.invite,bootstrapToken:token()})).state,'enrolled');
 }finally{f.sql.close();}
});
test('desktop retains token before redeem and reconciles a lost HTTP response',async()=>{
 const f=fixture();try{
  const invite=await issueMailEnrollmentInvite(f.DB,owner),records=new Map();let redemptionCalls=0;
  const store={async read(name){if(!records.has(name))throw Error('Missing');return records.get(name);},async write(name,r){if(records.has(name))throw Error('Immutable');records.set(name,structuredClone(r));}};
  const origin='https://mail.example.com';
  const client=createManagedMailClient({origin,store,fetcher:async(url,opts)=>{
   if(url.endsWith('/v1/enrollment/redeem')){
    redemptionCalls++;
    assert.equal(records.get('mailbootstrap-'+invite.installationId).token,JSON.parse(opts.body).bootstrapToken);
    const response=await f.fetcher(url,opts);assert.equal(response.status,200);throw Error('Lost response');
   }
   return f.fetcher(url,opts);
  }});
  const args={...invite,expectedEmail:owner.expectedEmail};
  await assert.rejects(client.redeemInvitation({...args,expectedEmail:'wrong@example.com'}));
  const expected={state:'retained',recordId:invite.installationId};
  assert.deepEqual(await client.redeemInvitation(args),expected);
  assert.deepEqual(await client.redeemInvitation(args),expected);
  assert.equal(redemptionCalls,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_delivery_ledger').get().n,0);
  assert.equal(Object.hasOwn(records.values().next().value,'invite'),false);
 }finally{f.sql.close();}
});
test('relay rejects arbitrary recipient overrides and refuses enrollment when disabled',async()=>{
 const f=fixture();try{
  const invite=await issueMailEnrollmentInvite(f.DB,owner);
  const request=(body)=>new Request('https://mail.example.com/v1/enrollment/redeem',{method:'POST',headers:{Authorization:'Bearer '+invite.invite,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(body)});
  assert.equal((await handleManagedMail(request({bootstrapToken:token(),email:'other@example.com'}),f.env)).status,400);
  assert.equal((await handleManagedMail(request({bootstrapToken:token()}),{...f.env,MAIL_RELAY_MODE:'production'})).status,503);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM mail_installations').get().n,0);
 }finally{f.sql.close();}
});
test('fresh TEST owner invitation to verified registration sends one simulated owner OTP and no customer messages',async t=>{
 const f=fixture();t.after(()=>f.sql.close());
 const invite=await issueMailEnrollmentInvite(f.DB,owner);
 const origin='https://mail.example.com',bootstrapId=invite.installationId,records=new Map(),out=[];
 const store={async read(n){if(!records.has(n))throw Error('Missing');return structuredClone(records.get(n))},
 async write(n,v){if(records.has(n))assert.deepEqual(records.get(n),v);records.set(n,structuredClone(v))},
 async listMailNext(){return [...records.values()].filter(r=>r.kind==='mailnext')}};
 const env={...f.env,MAIL_VERIFICATION_SECRET:token()};
 const fetcher=(url,opts)=>{
  assert.equal(new URL(url).origin,origin);
  const headers=new Headers(opts.headers);headers.set('CF-Connecting-IP','192.0.2.1');
  return handleManagedMail(new Request(url,{...opts,headers}),env,{fetchImpl:async(_,o)=>{
   out.push(JSON.parse(o.body)); return {status:201,json:async()=>({messageId:'in-memory'})};
  }});
 };
 const client=createManagedMailClient({origin,store,fetcher});
 const cfg={origin,bootstrapId,store,client,stillCurrent:async()=>true};
 const local={owner:{role:'Super Admin',userId:'usr-owner',userCreatedAt:'2026-12-01T00:00:00.000Z',email:owner.expectedEmail},database:{database:'hardware_pos_ars',system_identifier:'12345',database_oid:'54321'}};
 const enrolled=await enrollManagedInstallation({...cfg,...local,consent:true,invitation:JSON.stringify(invite)});
 assert.deepEqual(enrolled,{state:'enrolled-staging'});assert.equal(out.length,0);
 const reg=createManagedRegistration(cfg);
 await assert.rejects(reg.request({...local,consent:false}));assert.equal(out.length,0);
 const result=await reg.request({...local,consent:true});assert.equal(result.state,'accepted');
 assert.equal(out.length,1);assert.deepEqual(out[0].to,[{email:owner.expectedEmail}]);
 const code=out[0].textContent.match(/Verification code: (\d{6})/)[1];
 assert.deepEqual(await reg.confirm({...local,challengeId:result.challengeId,code}),{state:'verified-staging'});
 const reopened=createManagedRegistration({...cfg,client:createManagedMailClient({origin,store,fetcher})});
 assert.deepEqual(await reopened.inspect(local),{state:'verified-staging'});
 assert.deepEqual(await reopened.request({...local,consent:true}),{state:'verified-staging'});
 assert.equal(out.length,1);
});

test('reviewed fresh setup ID binds issuance and expired predecessor replacement without editing runtime', {skip:process.platform==='win32'},async()=>{
 const {runTrustedOperatorCommand}=await import('../cloud/mail-relay/operator-invite.mjs');
 const {mkdtempSync,rmSync,realpathSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const directory=mkdtempSync(join(realpathSync(tmpdir()),'ars-operator-'));
 const f=fixture(),id=crypto.randomUUID(),next=crypto.randomUUID();
 f.sql.exec(readFileSync(new URL("../cloud/mail-relay/migrations/0005_enrollment_lifecycle.sql",import.meta.url),"utf8"));
 const run=(action,...args)=>runTrustedOperatorCommand({db:f.DB,args:[action,owner.ownerId,owner.expectedEmail,...args]});
 try{
  await assert.rejects(run('issue-for-setup',id,directory));
  await assert.rejects(run('issue-for-setup','invalid',directory,'--reviewed'));
  const first=await run('issue-for-setup',id,directory,'--reviewed');
  assert.equal(first.installationId,id);
  await assert.rejects(run('replace-for-setup',next,directory,id));
  f.sql.prepare('UPDATE mail_enrollment_invites SET issued_at=issued_at-901, expires_at=expires_at-901').run();
  const replacement=await run('replace-for-setup',next,directory,id,'--reviewed');
  assert.equal(replacement.installationId,next);
  const packet=readFileSync(join(directory,owner.ownerId+'.replacement-'+id+'.ready.json'),'utf8');
  const {parseManagedInvitation}=await import('../scripts/managed-mail-enrollment.mjs');
  assert.throws(()=>parseManagedInvitation(packet,{bootstrapId:id,expectedEmail:owner.expectedEmail}));
  assert.equal(parseManagedInvitation(packet,{bootstrapId:next,expectedEmail:owner.expectedEmail}).installationId,next);
 }finally{f.sql.close();rmSync(directory,{recursive:true,force:true});}
});
