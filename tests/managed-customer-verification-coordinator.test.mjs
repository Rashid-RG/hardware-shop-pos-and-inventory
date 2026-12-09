import test from 'node:test';
import assert from 'node:assert/strict';
import {runManagedCustomerVerification} from '../backend/services/managedCustomerVerification.mjs';
const binding={credentialId:'cred',email:'owner@example.com',ownerId:'owner',installationId:'device'};
const revision='12345678-1234-4123-8123-123456789abc';
function fixture(){
 let row={revision,email:'customer@example.com',incarnation:'2026-12-10'},active=true;
 const calls=[];
 const db={async query(sql,args){calls.push({sql,args});return {rows:row?[row]:[]};}};
 const input={db,shopId:'shop',customerId:'c',revision,operation:'confirm',challengeId:revision,code:'123456',binding,allowed:()=>active};
 return {input,calls,change:()=>{row={...row,email:'other@example.com'};},withdraw:()=>{row=null;},pause:()=>{active=false;}};
}
test('managed verification rechecks exact customer binding and never stores a local verification claim',async()=>{
 const f=fixture();
 const result=await runManagedCustomerVerification({...f.input,client:{async customerVerification(args){assert.equal(args.customerEmail,'customer@example.com');assert.equal(args.expectedEmail,binding.email);assert.equal(await args.stillCurrent(),true);return {state:'verified',challengeId:revision};}}});
 assert.deepEqual(result,{state:'verified'});assert.ok(f.calls.every(x=>x.sql.startsWith('SELECT')));
});
test('consent withdrawal, address change and recovery pause suppress a remote success',async()=>{
 for(const change of ['change','withdraw','pause']){
  const f=fixture();
  const result=await runManagedCustomerVerification({...f.input,client:{async customerVerification(args){f[change]();assert.equal(await args.stillCurrent(),false);return {state:'verified',challengeId:revision};}}});
  assert.deepEqual(result,{state:'held-for-review'});
 }
});
test('request returns challenge only, never code or address; wrong confirmation challenge fails closed',async()=>{
 const f=fixture();
 const client={async customerVerification(){return {state:'accepted',challengeId:revision,code:'secret',recipient:'private@example.com'};}};
 assert.deepEqual(await runManagedCustomerVerification({...f.input,operation:'request',client}),{state:'accepted',challengeId:revision});
 assert.deepEqual(await runManagedCustomerVerification({...f.input,client:{async customerVerification(){return {state:'verified',challengeId:'wrong'};}}}),{state:'held-for-review'});
});
