import test from 'node:test';
import assert from 'node:assert/strict';
import {operationalBackgroundAllowed,runOperationalStages} from '../scripts/operational-background-guard.mjs';
const healthy={recoveryBusinessAllowed:()=>true,nativeCoordinator:null,shutdownRequested:false,databaseWriteHealthy:true,writerHeartbeatRetrying:false};
test('readiness-only, unhealthy writer, shutdown and coordinator block background work',()=>{
 assert.equal(operationalBackgroundAllowed(healthy),true);
 for(const patch of [{recoveryBusinessAllowed:()=>false},{recoveryBusinessAllowed:()=>{throw Error('invalid');}},{recoveryBusinessAllowed:()=>1},{nativeCoordinator:{}},{shutdownRequested:true},{databaseWriteHealthy:false},{writerHeartbeatRetrying:true}])assert.equal(operationalBackgroundAllowed({...healthy,...patch}),false);
});
test('background stages recheck release before every operation',async()=>{
 let allowed=false;const seen=[];
 const tasks=[async()=>{seen.push('reports');allowed=false;},async()=>seen.push('backup'),async()=>seen.push('reminders')];
 assert.equal(await runOperationalStages(()=>allowed,tasks),false);
 assert.deepEqual(seen,[]);
 allowed=true;assert.equal(await runOperationalStages(()=>allowed,tasks),false);
 assert.deepEqual(seen,['reports']);
 allowed=true;assert.equal(await runOperationalStages(()=>allowed,tasks.slice(1)),true);
 assert.deepEqual(seen,['reports','backup','reminders']);
});
