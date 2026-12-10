import test from 'node:test';
import assert from 'node:assert/strict';
import {syncCustomerRevocations} from '../backend/services/customerConsentSync.mjs';
const key='a'.repeat(64),binding={ownerId:'owner',installationId:'device',credentialId:'cred',email:'owner@example.com'};
function fixture(){
 let ack=false,online=false;const calls=[];
 const guard={pendingRevocations:async()=>ack?[]:[key],acknowledgeRevocation:async(owner,k)=>{assert.equal(owner,binding.ownerId);assert.equal(k,key);ack=true;return true;}};
 const client={async revokeCustomerConsent(input){calls.push(input);return {state:online?'revoked':'held-for-review'};}};
 return {calls,ack:()=>ack,online:()=>{online=true;},args:{guard,client,binding,allowed:()=>true}};
}
test('offline or lost response retains pending withdrawal; successful retry acknowledges once',async()=>{
 const f=fixture();assert.equal(await syncCustomerRevocations(f.args),'deferred');assert.equal(f.ack(),false);
 f.online();assert.equal(await syncCustomerRevocations(f.args),'synchronized');assert.equal(f.ack(),true);
 assert.equal(await syncCustomerRevocations(f.args),'idle');assert.equal(f.calls.length,2);
 assert.equal(f.calls[0].consentKey,key);assert.equal(f.calls[0].expectedOwnerId,binding.ownerId);
});
test('lifecycle pause or failed acknowledgment cannot falsely mark a withdrawal synchronized',async()=>{
 const f=fixture();f.online();
 assert.equal(await syncCustomerRevocations({...f.args,allowed:()=>false}),'paused');assert.equal(f.calls.length,0);
 assert.equal(await syncCustomerRevocations({...f.args,guard:{...f.args.guard,acknowledgeRevocation:async()=>false}}),'deferred');
 assert.equal(f.ack(),false);
});
test('owner or database switch during pending lookup pauses before transport',async()=>{
 const f=fixture();f.online();let current=true;
 const result=await syncCustomerRevocations({...f.args,current:async()=>current,guard:{...f.args.guard,pendingRevocations:async()=>{current=false;return [key];}}});
 assert.equal(result,'paused');assert.equal(f.calls.length,0);assert.equal(f.ack(),false);
});
test('identity switch during hosted request never acknowledges the old withdrawal',async()=>{
 const f=fixture();let current=true;
 const result=await syncCustomerRevocations({...f.args,current:async()=>current,client:{async revokeCustomerConsent(input){assert.equal(await input.stillCurrent(),true);current=false;assert.equal(await input.stillCurrent(),false);return {state:'revoked'};}}});
 assert.equal(result,'deferred');assert.equal(f.ack(),false);
 f.online();current=true;assert.equal(await syncCustomerRevocations({...f.args,current:async()=>current}),'synchronized');
});
test('unavailable or nonboolean identity check fails closed',async()=>{
 const f=fixture();f.online();
 assert.equal(await syncCustomerRevocations({...f.args,current:async()=>1}),'paused');
 assert.equal(await syncCustomerRevocations({...f.args,current:async()=>{throw Error('database unavailable');}}),'deferred');
 assert.equal(f.calls.length,0);assert.equal(f.ack(),false);
});
