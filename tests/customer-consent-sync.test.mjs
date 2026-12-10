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
