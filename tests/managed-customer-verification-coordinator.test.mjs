import test from 'node:test';
import assert from 'node:assert/strict';
import {runManagedCustomerVerification} from '../backend/services/managedCustomerVerification.mjs';
const binding={credentialId:'cred',email:'owner@example.com',ownerId:'owner',installationId:'device'};
const revision='12345678-1234-4123-8123-123456789abc',challenge='12345678-1234-4123-8123-123456789abd';
function fixture(){
 let row={revision,email:'customer@example.com',incarnation:'2026-12-10'},active=true,pending=true,approved=false;
 const calls=[];
 const query=async(sql,args)=>{calls.push({sql,args});return {rows:sql.startsWith('SELECT p.revision')&&row?[row]:[]};};
 const db={query,connect:async()=>({query,release(){}})};
 const guard={retainChallenge:async()=>{pending=true;return true;},authorizeChallenge:async()=>pending,attestVerifiedChallenge:async()=>{calls.push({sql:'external-attestation'});approved=true;return pending;},authorizeConsent:async()=>approved};
 const input={db,shopId:'shop',customerId:'c',revision,operation:'confirm',challengeId:challenge,code:'123456',binding,allowed:()=>active,guard};
 return {input,calls,change:()=>{row={...row,email:'other@example.com'};},withdraw:()=>{row=null;},pause:()=>{active=false;},lose:()=>{pending=false;}};
}
test('managed verification retains independent consent before writing a local queue-admission hint',async()=>{
 const f=fixture();
 const result=await runManagedCustomerVerification({...f.input,client:{async customerVerification(args){assert.equal(args.customerEmail,'customer@example.com');assert.equal(args.expectedEmail,binding.email);assert.equal(await args.stillCurrent(),true);return {state:'verified',challengeId:challenge};}}});
 assert.deepEqual(result,{state:'verified'});
 const write=f.calls.findIndex(x=>x.sql.startsWith('INSERT INTO ars_customer_email_verification'));
 assert.ok(write>f.calls.findIndex(x=>x.sql==='external-attestation'));assert.equal(f.calls.at(-1).sql,'COMMIT');
 assert.equal(JSON.stringify(f.calls).includes('"123456"'),false);
});
test('consent withdrawal, address change and recovery pause suppress a remote success',async()=>{
 for(const change of ['change','withdraw','pause']){
  const f=fixture();
  const result=await runManagedCustomerVerification({...f.input,client:{async customerVerification(args){f[change]();assert.equal(await args.stillCurrent(),false);return {state:'verified',challengeId:challenge};}}});
  assert.deepEqual(result,{state:'held-for-review'});assert.ok(!f.calls.some(x=>x.sql.startsWith('INSERT')));
 }
});
test('request retains challenge only, never code or address in response; wrong challenge fails closed',async()=>{
 const f=fixture();
 const client={async customerVerification(){return {state:'accepted',challengeId:challenge,code:'secret',recipient:'private@example.com'};}};
 assert.deepEqual(await runManagedCustomerVerification({...f.input,operation:'request',client}),{state:'accepted',challengeId:challenge});
 assert.deepEqual(await runManagedCustomerVerification({...f.input,client:{async customerVerification(){return {state:'verified',challengeId:'wrong'};}}}),{state:'held-for-review'});
});
test('missing independent challenge or missing guard blocks even a previously verified remote result',async()=>{
 const f=fixture();f.lose();const client={async customerVerification(){throw Error('must not contact relay');}};
 assert.deepEqual(await runManagedCustomerVerification({...f.input,client}),{state:'held-for-review'});
 assert.deepEqual(await runManagedCustomerVerification({...f.input,client,guard:null}),{state:'held-for-review'});
 assert.ok(!f.calls.some(x=>x.sql.startsWith('INSERT')));
});
test('failed external attestation rolls back before storing verified row',async()=>{
 const f=fixture();f.input.guard.attestVerifiedChallenge=async()=>false;
 assert.deepEqual(await runManagedCustomerVerification({...f.input,client:{async customerVerification(){return {state:'verified',challengeId:challenge};}}}),{state:'held-for-review'});
 assert.equal(f.calls.at(-1).sql,'ROLLBACK');assert.ok(!f.calls.some(x=>x.sql.startsWith('INSERT')));
});
