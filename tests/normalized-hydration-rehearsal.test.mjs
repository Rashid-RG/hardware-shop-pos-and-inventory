import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizedHydrationQueries,rehearseNormalizedHydration,hydrationQueryEvidence} from '../scripts/normalized-hydration-queries.mjs';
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

test('content digest detects changed values at equal counts and is stable under row/key reordering',async()=>{
 const rows=[{id:'p1',quantity:2,meta:{z:1,a:'x'}},{id:'p2',quantity:3,meta:{}}];
 const result=rows=>({rowCount:rows.length,rows});
 const first=hydrationQueryEvidence(result(rows));
 assert.deepEqual(first,hydrationQueryEvidence(result([{meta:{},quantity:3,id:'p2'},{meta:{a:'x',z:1},quantity:2,id:'p1'}])));
 assert.notEqual(first.rowsDigest,hydrationQueryEvidence(result([{...rows[0],quantity:3},rows[1]])).rowsDigest);
 assert.notEqual(first.rowsDigest,hydrationQueryEvidence(result([rows[0],rows[0]])).rowsDigest);
 assert.throws(()=>hydrationQueryEvidence(result([{quantity:NaN}])),/Invalid hydration number/);
 const observe=rows=>rehearseNormalizedHydration({query:async()=>result(rows)},async()=>{});
 const before=await observe(rows),after=await observe([{...rows[0],quantity:3},rows[1]]);
 assert.equal(before.observationVersion,2);
 assert.notEqual(before.observationDigest,after.observationDigest);
 assert.doesNotMatch(JSON.stringify(before),/p1|quantity|rowsDigest/);
});

test('user hydration retains exact UTC creation time instead of a millisecond Date',()=>{
 assert.match(normalizedHydrationQueries[0],/to_char\(created_at AT TIME ZONE 'UTC',/);
 assert.match(normalizedHydrationQueries[0],/SS\.US/);
 assert.match(normalizedHydrationQueries[0],/AS created_at_exact FROM users/);
 const source=readFileSync(new URL('../backend/normalizedState.ts',import.meta.url),'utf8');
 assert.match(source,/createdAt: typeof row\.created_at_exact === 'string' \? row\.created_at_exact/);
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.equal((server.match(/AS created_at_exact,updated_at/g)||[]).length,2);
 assert.match(server,/user\.createdAt=created\.rows\[0\]\.created_at_exact/);
 assert.match(server,/newUser\.createdAt=created\.rows\[0\]\.created_at_exact/);
});
