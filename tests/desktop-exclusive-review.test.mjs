import test from 'node:test';
import assert from 'node:assert/strict';
import {assertDesktopReviewQuiet,withExclusiveDesktopReview} from '../scripts/desktop-exclusive-review.mjs';
function fixture(observations){
 const calls=[],controller=new AbortController();let i=0;
 const client={async query(sql){calls.push(sql);if(sql.includes('pg_stat_clear_snapshot'))return {rows:[{}]};return {rows:[observations[Math.min(i++,observations.length-1)]]};}};
 const fence={signal:controller.signal,assertActive:async()=>calls.push('fence')};
 return {calls,controller,client,fence};
}
const quiet={visible:true,quiet:true};
test('every review boundary refreshes statistics and rechecks exclusion',async()=>{
 const f=fixture([quiet]);
 assert.equal(await withExclusiveDesktopReview(f.client,f.fence,async scope=>{await scope.assertActive();return 7}),7);
 assert.equal(f.calls.filter(s=>s.includes('pg_stat_clear_snapshot')).length,3);
 assert.equal(f.calls.filter(s=>s.includes('pg_prepared_xacts')).length,3);
 assert.equal(f.calls.filter(s=>s==='fence').length,6);
});
test('late client or prepared transaction blocks an otherwise successful review',async()=>{
 const f=fixture([quiet,{visible:true,quiet:false}]);
 await assert.rejects(withExclusiveDesktopReview(f.client,f.fence,async()=>7),/session exclusion/);
});
test('unknown visibility or malformed result cannot pass',async()=>{
 for(const observation of [{visible:false,quiet:true},{visible:true,quiet:null},{}]){
  const f=fixture([observation]);await assert.rejects(assertDesktopReviewQuiet(f.client),/session exclusion/);
 }
});
test('aborted scope and lost table protection block review',async()=>{
 const f=fixture([quiet]);f.controller.abort();
 await assert.rejects(withExclusiveDesktopReview(f.client,f.fence,async()=>7),/interrupted/);
 const g=fixture([quiet]);let calls=0;g.fence.assertActive=async()=>{if(++calls===2)throw Error('fence lost')};
 await assert.rejects(withExclusiveDesktopReview(g.client,g.fence,async()=>7),/fence lost/);
});
