import test from 'node:test';
import assert from 'node:assert/strict';
import {runRecoverySchemaTransaction} from '../backend/transactionFenceOwnership.mjs';
function fixture({failAt,commitCommand='COMMIT',failCheck=0}={}){
 const events=[];let checks=0;
 const client={async query(sql){events.push(sql);if(sql===failAt)throw Error('query failure');return {command:sql==='COMMIT'?commitCommand:sql};},release(discard){events.push('release:'+discard)}};
 const pool={async connect(){events.push('connect');return client;}};
 const check=async()=>{events.push('check');if(++checks===failCheck)throw Error('protection lost');};
 const work=async database=>{assert.equal(database,client);await database.query('DDL 1');await database.query('DDL 2');};
 return {events,pool,check,work};
}
test('recovery schema transaction commits only after all statements and protection checks',async()=>{
 const f=fixture();await runRecoverySchemaTransaction(f.pool,f.check,f.work);
 assert.deepEqual(f.events,['check','connect','BEGIN','check','DDL 1','DDL 2','check','COMMIT','check','release:false']);
});
test('recovery schema errors and precommit protection loss roll back without retry',async()=>{
 for(const options of [{failAt:'DDL 2'},{failCheck:3},{failAt:'COMMIT'},{commitCommand:'ROLLBACK'}]){
  const f=fixture(options);await assert.rejects(runRecoverySchemaTransaction(f.pool,f.check,f.work));
  assert.ok(f.events.includes('ROLLBACK'));assert.equal(f.events.at(-1),'release:true');
  assert.ok(f.events.filter(v=>v==='COMMIT').length<=1);
 }
});
test('postcommit protection loss does not attempt to undo a confirmed commit',async()=>{
 const f=fixture({failCheck:4});await assert.rejects(runRecoverySchemaTransaction(f.pool,f.check,f.work),/protection lost/);
 assert.ok(f.events.includes('COMMIT'));assert.ok(!f.events.includes('ROLLBACK'));
});
