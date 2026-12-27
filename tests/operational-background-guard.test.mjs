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

test('the active stage finishes but a new checkout, backup or writer check defers later services',async()=>{
 for(const interrupt of ['checkout','backup','writer','pool']){
  let release,quiet=true;
  const calls=[];
  const counts={registeredDesktop:true,pendingMutationRequests:0,manualBackupRunning:false,poolTotalCount:2,poolIdleCount:2,poolWaitingCount:0};
  const tasks=[async()=>{calls.push('started');await new Promise(resolve=>{release=resolve;});calls.push('finished');},
   async()=>calls.push('drive'),async()=>calls.push('email')];
  const run=runOperationalStages(()=>true,tasks,()=>quiet&&desktopBackgroundCycleAllowed(counts));
  assert.deepEqual(calls,['started']);
  if(interrupt==='checkout')counts.pendingMutationRequests++;
  if(interrupt==='backup')counts.manualBackupRunning=true;
  if(interrupt==='writer')quiet=false;
  if(interrupt==='pool')counts.poolIdleCount--;
  release();
  assert.equal(await run,false);
  assert.deepEqual(calls,['started','finished']);
 }
});

test('the server settles background activity before a deferred writer check',()=>{
 const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const cycle=server.slice(server.indexOf('reportWork=runOperationalStages'),server.indexOf('const outstandingReportTimer='));
 assert.match(cycle,/\],\(\)=>!deferredLookup&&quietBetweenStages\(\)\)/);
 assert.match(cycle,/if\(deferredLookup&&desktopCheckpoint&&singleWriterLease\)\{void verifyWriterRead\(singleWriterLease,true\);return;/);
 assert.match(cycle,/backgroundMutationActive=false;finish\?\.\(settled\)[\s\S]*registeredDesktopNeedsWriterCheck\(\)[\s\S]*verifyWriterRead\(singleWriterLease,true\)/);
 assert.match(server,/preparedUpdateOnClose:checking\?null:/);
 assert.match(cycle,/takeDeferredCheck\(desktopUpdateMonitor.details\(\)\)[\s\S]*desktopUpdateMonitor.checkNow\(\)/);
});

test('unavailable report discovery defers the cycle before any report generation or delivery',async()=>{
 const {stripTypeScriptTypes}=await import('node:module');
 const {runInNewContext}=await import('node:vm');
 const src=readFileSync(new URL('../backend/outstandingReports.ts',import.meta.url),'utf8');
 const section=src.slice(src.indexOf('export async function runOutstandingSchedules')).replace('export ','');
 const snapshots=[];
 const run=runInNewContext(stripTypeScriptTypes(section)+'\nrunOutstandingSchedules',{console:{warn(){}},generateOutstandingSnapshot:async(_db,shop)=>snapshots.push(shop)});
 assert.equal(await run({query:async()=>{throw Error('server starting');}}),false);
 assert.deepEqual(snapshots,[]);
 const db={query:async()=>({rows:[{shop_id:'a'},{shop_id:'b'}]})};
 assert.equal(await run(db,()=>snapshots.length===0),false);
 assert.deepEqual(snapshots,['a']);
 assert.equal(await run(db),true);
 assert.deepEqual(snapshots,['a','a','b']);
});
