import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {createManagedRegistration} from '../scripts/managed-registration.mjs';

const origin='https://mail.example.com';
const owner={userId:'usr-1',userCreatedAt:'2026-12-01T00:00:00.000Z',email:'owner@example.com',role:'Super Admin'};
const database={database:'hardware_pos_ars',system_identifier:'123456789',database_oid:'12345'};
function fixture(){
 const bootstrapId=randomUUID(),challengeId=randomUUID(),token=()=>randomBytes(32).toString('base64url');
 const bootstrap={schema:1,kind:'mailbootstrap',id:bootstrapId,origin,email:owner.email,ownerId:'owner-1',installationId:'device-1',token:token()};
 const records=new Map([['mailbootstrap-'+bootstrapId,bootstrap]]),calls=[];
 let current=true,verified=false,lose=false;
 const store={async read(name){if(!records.has(name))throw Error('Missing record');return structuredClone(records.get(name));},async write(name,r){if(records.has(name))assert.deepEqual(records.get(name),r);else records.set(name,structuredClone(r));},async listMailNext(){return [...records.entries()].filter(([name])=>name.startsWith('mailnext-')).map(([,r])=>structuredClone(r));}};
 const client={async requestVerification(id){calls.push('request');assert.equal(id,bootstrapId);assert.ok(records.has('mailstage-'+bootstrapId));return {state:'accepted',challengeId};},async confirmVerification(args){calls.push('confirm');assert.equal(args.recordId,bootstrapId);assert.equal(args.challengeId,challengeId);if(args.code!=='123456')return {state:'not-confirmed'};verified=true;records.set('mailnext-'+challengeId,{...bootstrap,kind:'mailnext',id:challengeId,challengeId,token:token()});return {state:lose?'held-for-review':'verified',credentialId:challengeId};},async inspectCredential(id,email){calls.push('inspect');return verified&&id===challengeId&&email===owner.email?{state:'authorized',ownerId:bootstrap.ownerId,installationId:bootstrap.installationId}:{state:'unavailable'};}};
 const registration=createManagedRegistration({origin,bootstrapId,store,client,stillCurrent:async()=>current});
 return {registration,records,calls,challengeId,stop:()=>{current=false;},lose:()=>{lose=true;}};
}
const args={owner,database};
test('consent and pre-provisioned exact registered email required before any send',async()=>{
 const f=fixture();
 await assert.rejects(f.registration.request({...args,consent:false}),/consent/);
 await assert.rejects(f.registration.request({...args,owner:{...owner,email:'other@example.com'},consent:true}),/differs/);
 assert.deepEqual(f.calls,[]);
 assert.equal(f.records.size,1);
});
test('request retains identity before OTP, confirmation proves remote credential without activating local delivery',async()=>{
 const f=fixture();
 assert.deepEqual(await f.registration.request({...args,consent:true}),{state:'accepted',challengeId:f.challengeId});
 assert.deepEqual(await f.registration.confirm({...args,challengeId:f.challengeId,code:'000000'}),{state:'not-confirmed'});
 assert.deepEqual(await f.registration.confirm({...args,challengeId:f.challengeId,code:'123456'}),{state:'verified-staging'});
 assert.deepEqual(await f.registration.inspect(args),{state:'verified-staging'});
 assert.deepEqual(await f.registration.request({...args,consent:true}),{state:'verified-staging'});
 assert.equal(f.calls.filter(x=>x==='request').length,1);
 assert.equal([...f.records.keys()].some(x=>x.startsWith('mailbinding-')),false);
});
test('changed local account or restored database cannot use retained stage',async()=>{
 const f=fixture();await f.registration.request({...args,consent:true});
 for(const changed of [{owner:{...owner,userId:'usr-2'},database},{owner:{...owner,userCreatedAt:'2026-12-02T00:00:00.000Z'},database},{owner,database:{...database,database_oid:'54321'}}]){
  await assert.rejects(f.registration.confirm({...changed,challengeId:f.challengeId,code:'123456'}),/differs/);
  await assert.rejects(f.registration.inspect(changed),/differs/);
 }
 assert.equal(f.calls.includes('confirm'),false);
});
test('lost confirmation response reconciles by reading retained credential without resending',async()=>{
 const f=fixture();await f.registration.request({...args,consent:true});f.lose();
 assert.deepEqual(await f.registration.confirm({...args,challengeId:f.challengeId,code:'123456'}),{state:'held-for-review'});
 assert.deepEqual(await f.registration.inspect(args),{state:'verified-staging'});
 assert.equal(f.calls.filter(x=>x==='confirm').length,1);
 assert.equal(f.calls.filter(x=>x==='request').length,1);
});
test('authorization revoked before operation prevents remote submission',async()=>{
 const f=fixture();await f.registration.request({...args,consent:true});f.stop();
 await assert.rejects(f.registration.confirm({...args,challengeId:f.challengeId,code:'123456'}),/authorization changed/);
 await assert.rejects(f.registration.inspect(args),/authorization changed/);
 assert.deepEqual(f.calls,['request']);
});
