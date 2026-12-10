import test from 'node:test';
import assert from 'node:assert/strict';
import {createCustomerEmailRuntimeStage} from '../backend/services/customerEmailRuntimeStage.mjs';
function fixture(){
 let enabled=true,live=true,pending=[],sync='idle',identity='i',valid=true;const calls=[];
 const context={get identity(){return identity;},binding:{ownerId:'owner'},current:async()=>live,guard:{pendingRevocations:async()=>pending,authorizeConsent:async()=>valid,reserve:async()=>{calls.push('reserve');return true;}}};
 const tick=createCustomerEmailRuntimeStage({allowed:()=>enabled,shops:async()=>[{id:'b',name:'B'},{id:'a',name:'A'}],openContext:async()=>context,recover:async s=>calls.push('recover:'+s),syncRevocations:async()=>{calls.push('sync');return sync;},run:async({shop,guard})=>{calls.push('run:'+shop.id);if(await guard.authorizeConsent({})&&await guard.reserve({}))return 'accepted';return 'paused';}});
 return {tick,calls,enable:v=>{enabled=v;},live:v=>{live=v;},pending:v=>{pending=v;},sync:v=>{sync=v;},identity:v=>{identity=v;},valid:v=>{valid=v;}};
}
test('runtime rotates shops and requires recovery before first delivery under each identity',async()=>{
 const f=fixture();f.enable(false);assert.equal(await f.tick(),'paused');assert.deepEqual(f.calls,[]);f.enable(true);
 for(let i=0;i<3;i++)assert.equal(await f.tick(),'accepted');
 assert.deepEqual(f.calls,['recover:a','sync','run:a','reserve','recover:b','sync','run:b','reserve','sync','run:a','reserve']);
 f.identity('new');assert.equal(await f.tick(),'accepted');assert.deepEqual(f.calls.slice(-4),['recover:b','sync','run:b','reserve']);
});
test('pending revocations, remote sync failure and invalid owner binding block submission',async()=>{
 const f=fixture();f.pending(['key']);assert.equal(await f.tick(),'deferred');assert.equal(f.calls.some(x=>x.startsWith('run:')),false);
 f.pending([]);f.sync('deferred');assert.equal(await f.tick(),'deferred');f.sync('idle');f.live(false);assert.equal(await f.tick(),'paused');assert.equal(f.calls.includes('reserve'),false);
});
test('withdrawal arriving during admission and missing external consent block intent reservation',async()=>{
 let pending=[];let reservations=0;
 const tick=createCustomerEmailRuntimeStage({allowed:()=>true,shops:async()=>[{id:'s',name:'S'}],openContext:async()=>({identity:'i',binding:{ownerId:'o'},current:async()=>true,guard:{pendingRevocations:async()=>pending,authorizeConsent:async()=>{pending=['new'];return true;},reserve:async()=>{reservations++;return true;}}}),recover:async()=>{},syncRevocations:async()=>'idle',run:async({guard})=>{if(!await guard.authorizeConsent({}))return 'paused';await guard.reserve({});return 'accepted';}});
 assert.equal(await tick(),'paused');assert.equal(reservations,0);
 const f=fixture();f.valid(false);assert.equal(await f.tick(),'paused');assert.equal(f.calls.includes('reserve'),false);
});
test('overlapping runtime calls cannot run a second worker',async()=>{
 let unblock;
 const tick=createCustomerEmailRuntimeStage({allowed:()=>true,shops:async()=>[],openContext:async()=>{await new Promise(r=>{unblock=r;});return null;},recover:async()=>{},syncRevocations:async()=>{},run:async()=>{}});
 const a=tick();while(!unblock)await Promise.resolve();assert.equal(await tick(),'paused');unblock();assert.equal(await a,'paused');
});
