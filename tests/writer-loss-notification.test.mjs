import test from 'node:test';
import assert from 'node:assert/strict';
import {idleWriterLossOrigin,isDuplicateIdleWriterLoss} from '../scripts/writer-loss-notification.mjs';
function fixture(){
 const client={},incident={primary:client,epoch:8n};
 return {origin:'transport',incident,client,epoch:8n,healthy:false,interrupted:true,assertCurrent:i=>i===incident};
}
test('the same retained idle incident coalesces transport and heartbeat reports',()=>{
 const f=fixture();
 assert.equal(isDuplicateIdleWriterLoss(f),true);
 assert.equal(isDuplicateIdleWriterLoss({...f,origin:'heartbeat'}),true);
});
test('commit, startup and unknown origins never qualify as idle losses',()=>{
 for(const origin of ['commit','startup',undefined,'unknown']){
  assert.equal(idleWriterLossOrigin(origin),false);
  assert.equal(isDuplicateIdleWriterLoss({...fixture(),origin}),false);
 }
});
test('changed writer, activity epoch or incident state never coalesces',()=>{
 const f=fixture();
 for(const changes of [{client:{}},{epoch:9n},{incident:null},{healthy:true},{interrupted:false}]){
  assert.equal(isDuplicateIdleWriterLoss({...f,...changes}),false);
 }
});
test('missing or changed durable evidence is not treated as duplicate',()=>{
 const f=fixture();
 for(const assertCurrent of [undefined,()=>false,()=>{throw Error('Marker changed');},()=>Promise.resolve(true)]){
  assert.equal(isDuplicateIdleWriterLoss({...f,assertCurrent}),false);
 }
});
