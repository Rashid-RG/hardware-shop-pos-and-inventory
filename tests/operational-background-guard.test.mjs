import test from 'node:test';
import assert from 'node:assert/strict';
import {operationalBackgroundAllowed,runOperationalStages,desktopBackgroundCycleAllowed,DESKTOP_BACKGROUND_INITIAL_DELAY_MS} from '../scripts/operational-background-guard.mjs';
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

import {readFileSync} from 'node:fs';

test('registered desktop defers new background cycles until foreground and pool are quiet',()=>{
 const idle={registeredDesktop:true,pendingMutationRequests:0,manualBackupRunning:false,poolTotalCount:2,poolIdleCount:2,poolWaitingCount:0};
 assert.equal(DESKTOP_BACKGROUND_INITIAL_DELAY_MS,15000);
 assert.equal(desktopBackgroundCycleAllowed(idle),true);
 for(const patch of [{pendingMutationRequests:1},{manualBackupRunning:true},{poolIdleCount:1},{poolWaitingCount:1},{poolIdleCount:3},{poolTotalCount:-1},{pendingMutationRequests:undefined},{poolWaitingCount:NaN}])
  assert.equal(desktopBackgroundCycleAllowed({...idle,...patch}),false);
 assert.equal(desktopBackgroundCycleAllowed({...idle,registeredDesktop:false,pendingMutationRequests:1}),true);
 assert.equal(desktopBackgroundCycleAllowed({...idle,poolTotalCount:0,poolIdleCount:0}),true);
});
test('foreground scheduling guard precedes durable activity admission and shutdown clears startup timer',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const tick=s.slice(s.indexOf('const reportTick=()=>{'),s.indexOf('const shutdown = (signal:'));
 const guard=tick.indexOf('desktopBackgroundCycleAllowed('),admit=tick.indexOf("beginDesktopActivity('background')");
 assert.ok(guard>=0&&admit>guard);
 assert.match(tick,/desktopCheckpoint\?setTimeout\(reportTick,DESKTOP_BACKGROUND_INITIAL_DELAY_MS\):null/);
 assert.match(tick,/setInterval\(reportTick,60000\)/);
 assert.match(tick,/if\(!initialDesktopReportTimer\)reportTick\(\)/);
 const shutdown=s.slice(s.indexOf('const shutdown = (signal:'));
 assert.match(shutdown,/clearInterval\(outstandingReportTimer\)/);
 assert.match(shutdown,/if\(initialDesktopReportTimer\)clearTimeout\(initialDesktopReportTimer\)/);
 assert.match(shutdown,/await reportWork/);
});
