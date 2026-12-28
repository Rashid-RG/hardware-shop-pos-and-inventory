// Exercise the installed scheduler without starting an HTTP server or a Drive client.
// CI uses a disposable PostgreSQL service. The default harness is entirely in memory
// apart from the real temporary desktop checkpoint and transaction evidence files.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AsyncLocalStorage} from 'node:async_hooks';
import {EventEmitter} from 'node:events';
import {stripTypeScriptTypes} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {installTransactionFence} from '../backend/transactionFence.ts';
import {verifyTransactionFenceOwnership} from '../backend/transactionFenceOwnership.mjs';
import {desktopReadScopeActive} from '../scripts/mutation-admission-evidence.mjs';
import {createDesktopCommitEvidence} from '../scripts/windows-desktop-commit-evidence.mjs';
import {createDesktopSessionCheckpoint,checkpointName} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {writerCommitReadDeadlineMs} from '../scripts/writer-startup-probe.mjs';
import {installedCloudBackupDecision} from '../scripts/installed-cloud-backup-policy.mjs';
import {frequentIntervalMs} from '../scripts/installed-frequent-backup-policy.mjs';
import * as hb from '../scripts/writer-heartbeat-recheck.mjs';
import * as stages from '../scripts/operational-background-guard.mjs';

const real=process.env.ARS_SCHEDULE_PG==='1';
const build=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const earlier=process.env.ARS_SCHEDULE_BASELINE==='1'
 ?fs.readFileSync(new URL('../.awake-dell/server.ts',import.meta.url),'utf8'):null;
if(earlier)assert.notEqual(build,earlier);
function extract(source,a,b){
 const i=source.indexOf(a),j=source.indexOf(b,i);
 assert.ok(i>=0&&j>i,'missing test boundary '+a);
 return source.slice(i,j)+'\n';
}
function scheduler(source){
 const cut=(a,b)=>extract(source,a,b);
 return stripTypeScriptTypes(
  cut('const beginDesktopActivity=', '// Non-authorizing diagnostics:')+
  cut('const registeredDesktopNeedsWriterCheck=', 'const stopWriterLeaseWatchdog=')+
  cut('const assertWriterBeforeCommit =','const LOGIN_ATTEMPT_LIMIT =')+
  cut('async function readInstalledCloudSchedule()', '// Explicit decisions only')+
  cut('async function scheduledBackupEnabled(', '// Fresh connection only: local operator')+
  cut('const backgroundAllowed=()', 'const idleForPreparation=')+
  cut('const observedBackgroundStage=', 'const outstandingReportTimer=')+
  '({tick(){reportTick();return reportWork},watch(){return verifyWriterRead(singleWriterLease)}})');
}
async function fixture(t,trace){
 if(!real){
  const pool=Object.assign(new EventEmitter(),{totalCount:1,idleCount:1,waitingCount:0});
  const client={async query(sql){
   trace.push(sql);
   if(sql.includes('ars_installed_cloud_schedule')&&state.unavailable)throw Error('schedule unavailable');
   return {command:sql.split(' ')[0],rows:[{enabled:true,acquired:true,owned:true,xid:null}]};
  },release(){pool.idleCount=1;}};
  const state={pool,async start(){pool.emit('connect',client);},async unlock(){state.denied=true;}};
  pool.connect=async()=>{pool.idleCount=0;client.release=()=>{pool.idleCount=1;};return client;};
  return state;
 }
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 const {default:pg}=await import('pg');
 const config={connectionString:'postgresql://postgres:fixture-only@127.0.0.1:55438/hardware_pos_ci',
  connectionTimeoutMillis:5000,query_timeout:5000,options:'-c search_path=pg_temp,pg_catalog'};
 const owner=new pg.Client(config),pool=new pg.Pool({...config,max:1});
 await owner.connect();
 t.after(async()=>{await pool.end();await owner.end();});
 const lock=await owner.query('SELECT pg_try_advisory_lock(1642958133,1) AS owned');
 assert.equal(lock.rows[0].owned,true);
 const pid=owner.processID;
 pool.on('connect',client=>{
  const raw=client.query.bind(client);
  client.query=(sql,...args)=>{trace.push(sql);return raw(sql,...args);};
 });
 const state={pool,owner,async start(){
  const c=await pool.connect();
  try{
   assert.notEqual(c.processID,pid);
   if(!state.unavailable){
    await c.query('BEGIN');
    await c.query('CREATE TEMP TABLE ars_installed_cloud_schedule(id text, enabled boolean, frequent_enabled boolean)');
    await c.query("INSERT INTO ars_installed_cloud_schedule VALUES ('local',true,false)");
    await c.query('COMMIT');
   }
  }finally{c.release();}
 },async unlock(){
   const result=await owner.query('SELECT pg_advisory_unlock(1642958133,1) AS ok');
   assert.equal(result.rows[0].ok,true);
   state.denied=true;
 },async verify(){
   const result=await owner.query('SELECT pg_backend_pid() AS pid');
   assert.equal(result.rows[0].pid,pid);
   if(!state.denied)await state.unlock();
 }};
 return state;
}

const soak=process.env.ARS_SCHEDULE_DAY==='1';
if(soak)assert.equal(real,false,'simulated time only');
for(const scenario of soak?['24 hours of overlapping watchdog checks']:[...(earlier?['Dell baseline']:[]),'entry','before commit','missing schedule','lost lock','repeated deadline','undelivered commit acknowledgement']){
 test('awake cloud schedule / '+scenario,{timeout:soak?240000:35000},async t=>{
  const baseline=scenario==='Dell baseline',missing=scenario==='missing schedule';
  const lost=scenario==='lost lock',repeat=scenario==='repeated deadline';
  const uncertain=scenario==='undelivered commit acknowledgement';
  const blocked=baseline||lost||repeat||uncertain;
  let slow=scenario==='entry'?1:2,overlap=false,overlapped=0;
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-tick-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const identity={pipe:'ars-pos-'+'2'.repeat(32),pid:process.pid,databaseBindingDigest:'a'.repeat(64),
   database:{database:'hardware_pos_ars',databaseOid:'1',systemIdentifier:'1'}};
  const file=path.join(root,checkpointName(identity.pipe)),trace=[],failures=[],timeouts=[];
  const db=await fixture(t,trace);
  db.unavailable=missing;
  let armed=false,reads=0,now=Date.UTC(2026,11,28,0,0,0),transfers=0,following=0,afterProof=0;
  const singleWriterLease={async query(q,args){
   const boundary=typeof q==='object';
   if(boundary){
    ++reads;
    assert.equal(q.query_timeout,5000);
    assert.match(q.text,/pg_locks/);
    if(armed&&!missing&&!uncertain&&(reads===slow||(repeat&&reads===slow+1))){
     const start=Date.now();
     if(overlap){now+=2000;void api.watch();overlapped++;await Promise.resolve();}
     try{
      if(db.owner)await db.owner.query({...q,text:q.text+' FROM pg_sleep(5.5)'});
      else throw Error('Query read timeout');
      throw Error('fixture failed to delay the ownership read');
     }catch(err){
      assert.equal(err.message,'Query read timeout');
      const elapsed=db.owner?Date.now()-start:5000;
      now+=elapsed-(overlap?2000:0);
      timeouts.push(elapsed);
      if(lost)await db.unlock();
      throw err;
     }
    }
   }else ++afterProof;
   return db.owner?db.owner.query(q,args):{rows:[{owned:!db.denied}]};
  }};
  const cp=createDesktopSessionCheckpoint({file,identity,mayIdle:()=>ctx.databaseWriteHealthy&&!ctx.interruptedWriteRequiresReview});
  const ctx={...hb,...stages,confirmRegisteredIdleWriterHeartbeat:(p,o)=>hb.confirmRegisteredIdleWriterHeartbeat(p,{...o,now:()=>now}),writerCommitReadDeadlineMs,installTransactionFence,verifyTransactionFenceOwnership,
   desktopReadScopeActive,desktopCheckpoint:cp,desktopCommitEvidence:createDesktopCommitEvidence({control:root,identity}),
   Date:class extends Date{static now(){return now;}},Error,fs,path,setTimeout,console,
   desktopWriterCheckDue:(a,b=now)=>hb.desktopWriterCheckDue(a,b),
   requestScope:new AsyncLocalStorage(),stageScope:new AsyncLocalStorage(),
   singleFlightWriterRead:hb.createWriterReadSingleFlight(),singleWriterLease,
   DATABASE_TRANSACTION_FENCE_ID:3,SINGLE_WRITER_LOCK_CLASS:1642958133,SINGLE_WRITER_LOCK_ID:1,
   managedDesktopCheckpoint:true,databaseWriteHealthy:true,interruptedWriteRequiresReview:false,
   writerHeartbeatRetrying:false,writerActivityEpoch:0n,lastWriterVerificationAt:now,
   backgroundCompletion:undefined,settledBackgroundEpoch:undefined,backgroundMutationActive:false,
   nativeCoordinator:null,shutdownRequested:false,startupGateHeld:false,pendingMutationRequests:0,
   manualBackupRunning:false,desktopUpdateMonitor:null,pool:db.pool,
   flagWriterLeaseLoss(client,e,origin){failures.push([origin,e.message]);ctx.databaseWriteHealthy=false;cp.invalidate();},
   desktopCheckpointFailure(e){failures.push(['checkpoint',e.message]);ctx.databaseWriteHealthy=false;},
   invalidateDesktopCheckpoint:()=>cp.invalidate(),runtimePaths:{root},recordWriterLoss(){failures.push(['denied']);},
   retainManagedWriterFailure(){},recoveryBusinessAllowed:()=>true,startOperationalDesktopServices(){},
   runOutstandingSchedules:async()=>{},dailyInstalledLocalBackup:async()=>{},
   installedBackupMode:()=>true,backupRoot:root,frequentIntervalMs,lastCloudAttempt:0,
   installedCloudBackupDecision:status=>installedCloudBackupDecision(status,now),recoveryColdStart:false,lastFrequentCheck:0,inspectInstalledBackupStorage:async()=>({capacity:{allowed:true}}),
   installedCloudRun:async()=>{++transfers;},runWhatsAppReminders:async()=>{++following;}};
  for(const k of ['queueOwnerDigest','queueSystemNotifications','deliverInvoiceEmail','recoverCustomerEmail',
   'syncHostedCustomerRevocations','planCustomerEmail','deliverCustomerEmail','refreshOwnerProof'])ctx[k]=async()=>{};
  cp.startupFinished();
  if(uncertain)db.pool.on('connect',client=>{
   const raw=client.query.bind(client);
   client.query=async(sql,...args)=>{
    const result=await raw(sql,...args);
    if(armed&&sql==='COMMIT')throw Error('fixture lost acknowledgement');
    return result;
   };
  });
  const api=vm.runInNewContext(scheduler(baseline?earlier:build),ctx);
  await db.start();
  assert.equal(cp.wakeEvidence().state,'settled');
  if(soak){
   const start=now;
   const status={phase:'verified',verifiedAt:new Date(start).toISOString(),archive:'ars-hardware_pos_ars-20261228-000000-000-'+'1'.repeat(32)+'-v2-with-uploads.dump'};
   assert.equal(installedCloudBackupDecision(status,start).reason,'current');
   fs.writeFileSync(path.join(root,'drive-status.json'),JSON.stringify(status));
   let stopped=0,commits=0,looks=0;
   const counters=[0,0,0,0,0];
   for(let tick=0;tick<=1440;++tick){
    const target=start+tick*60000;
    while(now+2000<=target){
     now+=2000;
     assert.equal(await api.watch(),true);
    }
    now=target;
    const final=tick===1440;
    armed=true; reads=0;
    // Each minute polls the daily and optional frequent schedules. Rotate the
    // delayed ownership check across both admission and precommit on each read.
    slow=!final&&tick%5===1?1+(Math.floor(tick/5)%4):0;
    overlap=!!slow&&(Math.floor(tick/20)%2===0);
    counters[slow]++;
    const before=following;
    const task=api.tick();assert.ok(task);
    await task;
    await ctx.singleFlightWriterRead.waitForPending(singleWriterLease);
    assert.equal(failures.length,0,JSON.stringify({tick,failures}));
    assert.equal(ctx.databaseWriteHealthy,true);
    assert.equal(ctx.writerHeartbeatRetrying,!!slow);
    assert.equal(ctx.backgroundMutationActive,false);
    assert.equal(cp.wakeEvidence().state,'settled');
    if(slow){
     assert.equal(before,following);
     assert.equal(api.tick(),null);
     stopped++;
     now+=2000;
     assert.equal(await api.watch(),true);
     assert.equal(ctx.writerHeartbeatRetrying,false);
    }else assert.equal(following,before+1);
    assert.equal(transfers,final?1:0);
    const polls=trace.filter(s=>s.includes('ars_installed_cloud_schedule')).length;
    const done=trace.filter(s=>s==='COMMIT').length;
    assert.equal(done,polls);assert.equal(trace.includes('ROLLBACK'),false);
    assert.equal(polls,final?1:2);
    commits+=done;looks+=polls;trace.length=0;
   }
   assert.deepEqual(counters,[1153,72,72,72,72]);
   assert.equal(timeouts.length,288);
   assert.equal(overlapped,144);
   assert.equal(stopped,288);
   assert.equal(looks,2881);
   assert.equal(looks,commits);
   assert.equal(following,1153);
   assert.equal(transfers,1);
   assert.deepEqual(failures,[]);
   console.log({stopped,overlapped,looks,commits,afterProof,following,transfers});
   return;
  }
  trace.length=0;reads=0;armed=true;
  const work=api.tick();
  assert.ok(work);
  await work;
  await ctx.singleFlightWriterRead.waitForPending(singleWriterLease);
  assert.equal(transfers,0);
  assert.equal(trace.filter(s=>s.includes('ars_installed_cloud_schedule')).length,1);
  assert.equal(trace.filter(s=>s==='COMMIT').length,missing||baseline||lost||repeat?0:1);
  assert.equal(trace.filter(s=>s==='ROLLBACK').length,blocked||missing?1:0);
  assert.equal(timeouts.length,missing||uncertain?0:repeat?2:1);
  assert.equal(ctx.manualBackupRunning,false);
  if(blocked){
   if(baseline||repeat)assert.deepEqual(failures[0],['commit','Query read timeout']);
   if(lost)assert.deepEqual(failures[0],['denied']);
   assert.equal(cp.wakeEvidence().state,'unverified');
   if(uncertain){
    // An unacknowledged schedule SELECT has no business mutation or writer loss.
    // The checkpoint must stay busy. A heartbeat cannot manufacture idle proof.
    assert.equal(cp.refreshSettledAfterWriterVerification(),false);
    assert.equal(cp.observeBeforeWriterLoss().activity,"unsettled-or-unknown");
    assert.equal(JSON.parse(fs.readFileSync(file)).phase,"busy");
   }else{
    assert.equal(ctx.databaseWriteHealthy,false);
    assert.equal(following,0);
   }
  }else{
   assert.deepEqual(failures,[]);
   if(!missing){
    assert.equal(ctx.writerHeartbeatRetrying,true);
    assert.equal(following,0);
    assert.equal(reads,3);
    assert.equal(await api.watch(),true);
    assert.equal(afterProof,1);
   }else assert.equal(following,1);
   assert.equal(ctx.writerHeartbeatRetrying,false);
   assert.equal(ctx.databaseWriteHealthy,true);
   assert.equal(cp.wakeEvidence().state,'settled');
   if(!missing){
    // Only a separate later tick may invoke the transfer stub, exactly once.
    now+=2000;
    await api.tick();
    assert.equal(transfers,1);
    assert.equal(following,1);
    assert.equal(trace.filter(s=>s==='COMMIT').length,2);
   }
  }
  await db.verify?.();
 });
}
