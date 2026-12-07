import test from 'node:test';
import assert from 'node:assert/strict';
import {createWriterContinuityLifecycle} from '../scripts/writer-continuity-lifecycle.mjs';
test('post-connect eligibility exception closes unpublished witness',async()=>{
 const lifecycle=createWriterContinuityLifecycle();
 let checks=0,closed=0;
 const witness={assertContinuous:async()=>true,close:async()=>{closed++;}};
 await assert.rejects(lifecycle.start(async()=>witness,()=>{if(++checks===2)throw Error('Identity read failed');return true;}),/Identity read failed/);
 assert.equal(closed,1);
 assert.equal(await lifecycle.assertContinuous(),false);
 await lifecycle.close();
 assert.equal(closed,1);
});
test('malformed witness with cleanup method is not leaked',async()=>{
 const lifecycle=createWriterContinuityLifecycle();
 let closed=0;
 await assert.rejects(lifecycle.start(async()=>({close:async()=>{closed++;}}),()=>true),/Invalid continuity witness/);
 assert.equal(closed,1);
 await lifecycle.close();
 assert.equal(closed,1);
});
