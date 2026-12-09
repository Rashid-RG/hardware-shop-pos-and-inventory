import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createManagedMailClient} from '../scripts/managed-mail-client.mjs';
import {validateAccountCredential} from '../scripts/windows-account-credentials.mjs';

const origin='https://mail.example.com';
function fixture(){
 const bootstrap={schema:1,kind:'mailbootstrap',id:randomUUID(),origin,ownerId:'owner-1',email:'owner@example.com',installationId:'installation-1',token:randomBytes(32).toString('base64url')};
 const challengeId=randomUUID(),records=new Map(),calls=[];
 let activeToken=bootstrap.token,scope='verification',loseConfirmation=false,failWrite=false,mismatch=false;
 const store={async read(name){if(!records.has(name))throw Error('Missing');return records.get(name);},async write(name,value){if(failWrite||records.has(name))throw Error('Protected write unavailable');records.set(name,structuredClone(value));}};
 const fetcher=async(url,opts)=>{
  const path=new URL(url).pathname,body=JSON.parse(opts.body),token=opts.headers.Authorization.slice(7);
  assert.equal(new URL(url).origin,origin);assert.equal(opts.redirect,'error');
  calls.push(path);
  const out=(data,status=200)=>new Response(JSON.stringify(data),{status});
  if(token!==activeToken)return out({state:'unauthorized'},401);
  if(path==='/v1/installation/status')return out({state:'authorized',ownerId:bootstrap.ownerId,installationId:bootstrap.installationId,email:mismatch?'wrong@example.com':bootstrap.email,revision:1,scope});
  if(path==='/v1/verification/request')return out({state:'accepted',challengeId});
  if(path==='/v1/verification/confirm'){
   assert.equal(records.get('mailnext-'+challengeId).token,body.nextToken);
   if(body.code!=='123456')return out({state:'not-confirmed'},409);
   activeToken=body.nextToken;scope='notifications';
   if(loseConfirmation)throw Error('Lost response');
   return out({state:'verified'});
  }
  if(path.startsWith('/v1/notifications/'))return out({state:'accepted'});
  throw Error('Unexpected route');
 };
 return {bootstrap,challengeId,records,calls,client:createManagedMailClient({origin,store,fetcher}),lose(){loseConfirmation=true;},fail(){failWrite=true;},mismatch(){mismatch=true;}};
}
test('mail credential validation rejects unexpected fields and non-HTTPS origin',()=>{
 const f=fixture(),r=f.bootstrap,name='mailbootstrap-'+r.id;
 assert.deepEqual(validateAccountCredential(name,r),r);
 assert.throws(()=>validateAccountCredential(name,{...r,origin:'http://mail.example.com'}));
 assert.throws(()=>validateAccountCredential(name,{...r,apiKey:'not-allowed'}));
 assert.throws(()=>validateAccountCredential(name,{...r,email:'other@example.com,owner@example.com'}));
});
test('retain only bootstrap credentials bound to authoritative service identity',async()=>{
 const f=fixture();f.mismatch();
 await assert.rejects(f.client.retainBootstrap(f.bootstrap),/identity unavailable/);
 assert.equal(f.records.size,0);
});
test('replacement token persists before confirmation and reconciles a lost response',async()=>{
 const f=fixture();
 await f.client.retainBootstrap(f.bootstrap);
 const requested=await f.client.requestVerification(f.bootstrap.id);
 assert.deepEqual(requested,{state:'accepted',challengeId:f.challengeId});
 f.lose();
 const args={recordId:f.bootstrap.id,challengeId:f.challengeId,code:'123456'};
 assert.deepEqual(await f.client.confirmVerification(args),{state:'verified',credentialId:f.challengeId});
 assert.deepEqual(await f.client.confirmVerification(args),{state:'verified',credentialId:f.challengeId});
 assert.equal(f.calls.filter(x=>x==='/v1/verification/confirm').length,1);
 assert.equal((await f.client.inspectCredential(f.challengeId,f.bootstrap.email)).state,'authorized');
 assert.equal((await f.client.inspectCredential(f.challengeId,'wrong@example.com')).state,'unavailable');
});
test('failed protected storage never sends a confirmation',async()=>{
 const f=fixture();await f.client.retainBootstrap(f.bootstrap);f.fail();
 await assert.rejects(f.client.confirmVerification({recordId:f.bootstrap.id,challengeId:f.challengeId,code:'123456'}),/Protected write/);
 assert.equal(f.calls.includes('/v1/verification/confirm'),false);
});
test('wrong code retains the exact replacement token and notifications require matching owner email',async()=>{
 const f=fixture();await f.client.retainBootstrap(f.bootstrap);
 const args={recordId:f.bootstrap.id,challengeId:f.challengeId,code:'000000'};
 assert.equal((await f.client.confirmVerification(args)).state,'not-confirmed');
 const saved=f.records.get('mailnext-'+f.challengeId).token;
 assert.equal((await f.client.confirmVerification({...args,code:'123456'})).state,'verified');
 assert.equal(f.records.get('mailnext-'+f.challengeId).token,saved);
 const notification={credentialId:f.challengeId,expectedEmail:'wrong@example.com',kind:'registration-welcome',snapshot:{name:'Owner'}};
 assert.equal((await f.client.submitNotification(notification)).state,'not-submitted');
 assert.equal((await f.client.submitNotification({...notification,expectedEmail:f.bootstrap.email})).state,'accepted');
 assert.equal(f.calls.filter(x=>x.startsWith('/v1/notifications/')).length,1);
});
