import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizedHydrationQueries,rehearseNormalizedHydration} from '../scripts/normalized-hydration-queries.mjs';
test('hydration rehearsal uses only the fixed SELECT inventory and returns no business rows',async()=>{
 const queries=[];let checks=0;
 const client={query:async sql=>{queries.push(sql);return {rowCount:1,rows:[{password_hash:'secret'}]};}};
 const result=await rehearseNormalizedHydration(client,async()=>{checks++;});
 assert.deepEqual(queries,normalizedHydrationQueries);
 assert.equal(queries.length,18);assert.ok(queries.every(q=>q.startsWith('SELECT ')));
 assert.equal(checks,19);assert.equal(result.applicationHydrated,false);assert.equal(result.startupAllowed,false);
 assert.doesNotMatch(JSON.stringify(result),/secret|password_hash/);
 await assert.rejects(rehearseNormalizedHydration({query:async()=>({rows:[],rowCount:0})},async()=>{}),/Existing normalized/);
 await assert.rejects(rehearseNormalizedHydration(client,async()=>{throw Error('lost');}),/lost/);
});
