import test from 'node:test';
import assert from 'node:assert/strict';
import {readCustomerDeliveryHistory,createCustomerRecoveryStage} from '../backend/services/customerEmailStatus.mjs';
test('history scopes exact customer and shop, limits rows, and omits sensitive fields',async()=>{
 let query,args;const db={async query(q,a){query=q;args=a;return {rows:[{kind:'invoice',status:'accepted',created_at:'today',finished_at:'today',recipient:'private@example.com',snapshot:{secret:true}},{kind:'payment-receipt',status:'retry',created_at:'today',next_attempt_at:'later'}]};}};
 const result=await readCustomerDeliveryHistory(db,'shop','customer');
 assert.deepEqual(args,['shop','customer']);assert.match(query,/c.created_at=o.customer_created_at/);assert.match(query,/LIMIT 50/);assert.match(query,/a.shop_id=o.shop_id/);
 assert.equal(result.entries[0].status,'accepted');assert.equal(result.entries[1].nextAttemptAt,'later');assert.equal(result.deliveryAvailable,false);assert.doesNotMatch(JSON.stringify(result),/private@example|secret/);
 await assert.rejects(readCustomerDeliveryHistory(db,'shop','cust-walkin'));
});
test('recovery is protected by guard and lifecycle; successful shops are visited once',async()=>{
 let enabled=false,guard=false;const calls=[];
 const tick=createCustomerRecoveryStage({allowed:()=>enabled,shops:async()=>['a','a','b'],openGuard:async()=>guard?{}:null,recover:async id=>calls.push(id)});
 assert.equal(await tick(),'paused');enabled=true;assert.equal(await tick(),'paused');guard=true;assert.equal(await tick(),'reconciled');assert.equal(await tick(),'reconciled');assert.deepEqual(calls,['a','b']);
});
test('failed recovery remains eligible; concurrent tick cannot run',async()=>{
 let unblock;let failed=true;const calls=[];const tick=createCustomerRecoveryStage({allowed:()=>true,shops:async()=>['a'],openGuard:async()=>({}),recover:async id=>{calls.push(id);if(failed){failed=false;await new Promise(r=>{unblock=r;});throw Error('failure');}}});
 const p=tick();while(!unblock)await Promise.resolve();assert.equal(await tick(),'paused');unblock();await assert.rejects(p,/failure/);assert.equal(await tick(),'reconciled');assert.deepEqual(calls,['a','a']);
});
