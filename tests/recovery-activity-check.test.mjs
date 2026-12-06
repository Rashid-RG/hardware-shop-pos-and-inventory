import test from 'node:test';
import assert from 'node:assert/strict';
import {assertRecoveryDatabaseIdle} from '../scripts/recovery-activity-check.mjs';
test('activity check refreshes the snapshot and requires complete visibility',async()=>{
 const sql=[];
 const client={query:async s=>{sql.push(s);return {rows:[{others:0,prepared:0,visible:true}]};}};
 assert.equal(await assertRecoveryDatabaseIdle(client),true);
 assert.equal(sql[0],'SELECT pg_stat_clear_snapshot()');
 assert.match(sql[1],/pg_prepared_xacts/);
 assert.match(sql[1],/pg_read_all_stats/);
});
test('unsettled, incomplete or malformed activity blocks recovery',async()=>{
 for(const rows of [[],[{others:1,prepared:0,visible:true}],[{others:0,prepared:1,visible:true}],[{others:0,prepared:0,visible:false}],[{others:'0',prepared:0,visible:true}]]){
  await assert.rejects(assertRecoveryDatabaseIdle({query:async()=>({rows})}),/requires review/);
 }
});
