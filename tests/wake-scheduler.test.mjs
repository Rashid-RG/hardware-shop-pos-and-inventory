import {AsyncLocalStorage} from 'node:async_hooks';
import {createDesktopSessionCheckpoint,checkpointName} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {runOperationalStages} from '../scripts/operational-background-guard.mjs';
import * as hb from '../scripts/writer-heartbeat-recheck.mjs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
const candidate=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
for(const order of ['suspended-fence','awake-fence','scheduled-local','scheduled-cloud','late-precheck','slow-completion','timeout-first','settle-first','reply-first','failed-stage','retained-intent','ownership-denied',...(process.env.ARS_WAKE_ISOLATED_PG==='1'?['previous-slow','baseline-stall','event-loop-stall']:[])]){
test('scheduler checks durable settlement and ownership for '+order,async testContext=>{
 const baseline=order==='baseline-stall';
 const previous=order==='previous-slow';
 const code=previous?fs.readFileSync(new URL('../.wake-previous/server.ts',import.meta.url),'utf8'):baseline?fs.readFileSync(new URL('../.wake-baseline/server.ts',import.meta.url),'utf8'):candidate;
 if(baseline)assert.notEqual(code,candidate);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-overlap-')));
 testContext.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const identity={pid:process.pid,pipe:'ars-pos-'+'1'.repeat(32)},file=path.join(root,checkpointName(identity.pipe));
 let t=90000,reads=0,release;
 let db,transaction,ownerPid,observedTimeout=false;
 if(process.env.ARS_WAKE_ISOLATED_PG==='1'){
  const url=new URL(process.env.DATABASE_URL);
  assert.equal(url.origin,'null');
  assert.equal(url.protocol,'postgresql:');
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.pathname,'/hardware_pos_ci');
  assert.equal(url.port,'55438');
  assert.ok(!url.search&&!url.hash&&process.env.GITHUB_ACTIONS==='true');
  const {default:pg}=await import('pg');
  db=new pg.Client({connectionString:url.href,query_timeout:5000,connectionTimeoutMillis:5000});
  await db.connect();
  if(order==='suspended-fence'||order==='awake-fence'){
   ownerPid=db.processID;
   transaction=new pg.Client({connectionString:url.href,query_timeout:5000,connectionTimeoutMillis:5000});
   await transaction.connect();
   testContext.after(()=>transaction.end());
   assert.notEqual(transaction.processID,ownerPid);
   await transaction.query('CREATE TEMP TABLE stage_receipts(id integer)');
  }
  // A client-side timeout may leave pg_sleep executing on the server.
  // Drain this fixture's own queue and confirm release before the next case.
  let acquired=false;
  testContext.after(async()=>{
   try{
    if(acquired){
     const released=await db.query('SELECT pg_advisory_unlock(1642958133,1) AS ok');
     assert.equal(released.rows[0].ok,true);
    }else await db.query('SELECT 1');
   }finally{await db.end();}
  });
  if(order!=='ownership-denied'){
   const lock=await db.query('SELECT pg_try_advisory_lock(1642958133,1) AS owned');
   acquired=lock.rows[0].owned;
   assert.equal(acquired,true);
  }
 }
 const blocked=previous||['failed-stage','retained-intent','ownership-denied'].includes(order);
 const ctx={requestScope:new AsyncLocalStorage(),stageScope:new AsyncLocalStorage(),...hb,confirmRegisteredIdleWriterHeartbeat:(p,o)=>hb.confirmRegisteredIdleWriterHeartbeat(p,{...o,now:()=>t}),Error,console:{...console,error(...args){if(order!=='failed-stage')throw Error(String(args[0]));}},Date:{now:()=>t},desktopWriterCheckDue:(a,b=t)=>hb.desktopWriterCheckDue(a,b),singleFlightWriterRead:hb.createWriterReadSingleFlight(),setTimeout,manualBackupRunning:false,pendingMutationRequests:0,startupGateHeld:false,shutdownRequested:false,writerHeartbeatRetrying:false,lastWriterVerificationAt:t,writerActivityEpoch:1n,backgroundMutationActive:true,databaseWriteHealthy:true,interruptedWriteRequiresReview:false,SINGLE_WRITER_LOCK_CLASS:1642958133,SINGLE_WRITER_LOCK_ID:1,
 singleWriterLease:{async query(sql,args){
   reads++;
   if(order==='suspended-fence'||order==='awake-fence'){
    if(reads===1){
     assert.match(sql.text,/^SELECT EXISTS .*pg_locks/);
     assert.equal(sql.query_timeout,5000);
     // Advance the simulated desktop clock with the actual SELECT pending.
     // The coalesced watchdog must wait for the schedule, never deadlock it.
     const delayed=db?db.query({...sql,text:sql.text+' FROM pg_sleep(5.5)'}):Promise.reject(Error('Query read timeout'));
     if(order==='awake-fence'){
      // A watchdog read queues behind the slow SELECT on the same pg client.
      // The desktop is awake and the elapsed time never reaches the wake threshold.
      t+=2000;
      void verify(ctx.singleWriterLease,false);
      await Promise.resolve();
      t+=3000;
     }else{
      t+=60000;
      void verify(ctx.singleWriterLease,true);
     }
     try{await delayed;assert.fail('Expected a client-side deadline');}
     catch(error){
      assert.equal(error.message,'Query read timeout');
      observedTimeout=true;
      throw error;
     }
    }
    const awake=order==='awake-fence';
    if(!awake||reads!==2)assert.equal(ctx.writerHeartbeatRetrying,true);
    assert.equal(ctx.backgroundMutationActive,reads<=(awake?3:2));
    if(db){
     assert.equal(db.processID,ownerPid);
     return db.query(sql,args);
    }
    return {rows:[{owned:true}]};
   }
   if(order==='late-precheck'){
    assert.equal(ctx.writerHeartbeatRetrying,true);
    assert.equal(ctx.backgroundMutationActive,reads===1);
    return db?db.query(sql,args):{rows:[{owned:true}]};
   }
   if(reads===1){
    if(previous||order==='slow-completion'){
     // A stale affirmative reply, then a stage taking longer than 40 x 50ms.
     const reply=db?await db.query(sql,args):{rows:[{owned:true}]};
     assert.equal(reply.rows[0].owned,true);
     t+=27179735;
     setTimeout(release,3200);
     return reply;
    }
    if(baseline||order==='event-loop-stall'){
     // Freeze only the test runner with the actual ownership read pending.
     // Windows and PostgreSQL keep running. Either timer ordering is valid.
     const start=Date.now();
     const reading=db.query(sql,args);
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,9000);
     t+=Date.now()-start;
     assert.ok(t-90000>8000);
     setTimeout(release,30);
     return reading;
    }
    t+=27179735;
    if(order==='retained-intent')fs.writeFileSync(path.join(root,'commit-intent-fixture.json'),'{}');
    if(order==='settle-first'){release();await work;}
    if(order!=='reply-first'){
     try{
      if(db)return await db.query({text:'SELECT pg_sleep(0.4)',query_timeout:100});
      throw Error('Query read timeout');
     }finally{if(order!=='settle-first')setTimeout(release,30);}
    }
    setTimeout(release,30);
   }
   if(order==='slow-completion'){
    assert.equal(ctx.writerHeartbeatRetrying,true);
    assert.equal(ctx.backgroundMutationActive,false);
    assert.equal(ctx.settledBackgroundEpoch,ctx.writerActivityEpoch);
   }
   if(db)return db.query(sql,args);
   return {rows:[{owned:order!=='ownership-denied'}]};
 }},
 flagWriterLeaseLoss(){ctx.databaseWriteHealthy=false;cp.invalidate();}};
 const cp=createDesktopSessionCheckpoint({file,identity,mayIdle:()=>ctx.databaseWriteHealthy});
 cp.startupFinished();ctx.desktopCheckpoint=cp;
 Object.assign(ctx,{runOperationalStages,desktopUpdateMonitor:null,desktopBackgroundCycleAllowed:()=>true,nativeCoordinator:null,recoveryBusinessAllowed:()=>true,backgroundAllowed:()=>true,quietBetweenStages:()=>!ctx.writerHeartbeatRetrying&&!ctx.singleFlightWriterRead.pending(ctx.singleWriterLease)&&!ctx.desktopWriterCheckDue(ctx.lastWriterVerificationAt),pool:{},startOperationalDesktopServices(){},beginDesktopActivity:category=>cp.enter(category),runOutstandingSchedules:()=>new Promise((resolve,reject)=>release=()=>order==='failed-stage'?reject(Error('simulated stage failure')):resolve()),backgroundMutationActive:false,settledBackgroundEpoch:undefined});
 for(const k of ['queueOwnerDigest','queueSystemNotifications','deliverInvoiceEmail','recoverCustomerEmail','syncHostedCustomerRevocations','planCustomerEmail','deliverCustomerEmail','refreshOwnerProof'])ctx[k]=()=>{throw Error('unexpected next stage')};
 const scheduled=order.startsWith('scheduled-');
 if(scheduled){
  // Run the real scheduled backup wrapper and scheduler. Replace only
  // storage and transfer operations with a controlled completion.
  const local=order==='scheduled-local';
  const wrapper=local?code.slice(code.indexOf('async function dailyInstalledLocalBackup('),code.indexOf("app.get('/api/backup/daily-local-status'")):
    code.slice(code.indexOf('async function dailyInstalledCloudBackup('),code.indexOf('// Fresh connection only: local operator'));
  const hold=()=>new Promise(resolve=>{release=()=>resolve(local?{archive:'test.dump'}:undefined);});
  Object.assign(ctx,{runOutstandingSchedules:async()=>{},dailyInstalledLocalBackup:async()=>{},
   Date:class extends Date{static now(){return t;}},manualBackupMode:()=>'windows-installed',
   reportDay:()=>'test-day',lastDailyLocalDay:'',lastDailyLocalAttempt:-2000000,dailyLocalStatus:{},
   backupRoot:root,fs,path,managedBackupName:/^unused$/,createVerifiedLocalBackup:hold,
   installedBackupMode:()=>true,frequentIntervalMs:1000,lastCloudAttempt:0,scheduledBackupEnabled:async()=>true,
   installedCloudBackupDecision:()=>({run:true}),inspectInstalledBackupStorage:async()=>({capacity:{allowed:true}}),
   backupChangeObservationAllowed:()=>true,installedCloudRun:hold});
  vm.runInNewContext(stripTypeScriptTypes(wrapper),ctx);
 }
 let commits=0;
 if(order==='suspended-fence'||order==='awake-fence'){
  ctx.managedDesktopCheckpoint=false;
  ctx.writerCommitReadDeadlineMs=()=>5000;
  ctx.runOutstandingSchedules=async()=>{
   await Promise.resolve();
   const probe=vm.runInNewContext(stripTypeScriptTypes(code.slice(code.indexOf('const assertWriterBeforeCommit ='),code.indexOf('const acquireTransactionFence =')))+'\nassertWriterBeforeCommit',ctx);
   if(transaction){
    await transaction.query('BEGIN');
    await transaction.query('INSERT INTO stage_receipts VALUES (1)');
   }
   try{
    await probe();
    assert.equal(ctx.writerHeartbeatRetrying,true);
    if(transaction)assert.equal((await transaction.query('COMMIT')).command,'COMMIT');
    commits++;
   }catch(error){
    if(transaction)await transaction.query('ROLLBACK');
    throw error;
   }
  };
 }
 const report=code.slice(code.indexOf('const observedBackgroundStage='),code.indexOf('const outstandingReportTimer='));
 const work=vm.runInNewContext(stripTypeScriptTypes(report)+'\nreportTick();reportWork',ctx);
 if(!work||!ctx.backgroundMutationActive)throw Error('background cycle missing');
 const verify=vm.runInNewContext(stripTypeScriptTypes(code.slice(code.indexOf('const registeredDesktopNeedsWriterCheck='),code.indexOf('const stopWriterLeaseWatchdog=')))+'\nverifyWriterRead',ctx);
 if(order==='suspended-fence'||order==='awake-fence'){
  await work;
  await ctx.singleFlightWriterRead.waitForPending(ctx.singleWriterLease);
  assert.equal(observedTimeout,true);
  if(order==='awake-fence'){
   assert.equal(ctx.writerHeartbeatRetrying,true);
   assert.equal(await verify(ctx.singleWriterLease),true);
  }
  if(transaction){
   assert.equal((await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,ownerPid);
   assert.deepEqual((await transaction.query('SELECT id FROM stage_receipts')).rows,[{id:1}]);
  }
  assert.equal(commits,1);
  assert.equal(reads,order==='awake-fence'?4:3);
  assert.equal(ctx.writerHeartbeatRetrying,false);
  assert.equal(ctx.databaseWriteHealthy,true);
  assert.equal(ctx.lastWriterVerificationAt,t);
  assert.equal(JSON.parse(fs.readFileSync(file)).phase,'idle');
  return;
 }
 if(scheduled){
  for(let n=0;n<100&&!release;n++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(typeof release,'function');
  assert.equal(ctx.manualBackupRunning,true);
  assert.equal(await verify(ctx.singleWriterLease),false);
  assert.equal(ctx.writerHeartbeatRetrying,true);
  await work;
  await ctx.singleFlightWriterRead.waitForPending(ctx.singleWriterLease);
  assert.equal(ctx.manualBackupRunning,false);
  assert.equal(ctx.databaseWriteHealthy,true);
  assert.equal(ctx.writerHeartbeatRetrying,false);
  assert.equal(ctx.lastWriterVerificationAt,t);
  assert.equal(reads,2);
  assert.equal(JSON.parse(fs.readFileSync(file)).phase,'idle');
  return;
 }
 if(order==='late-precheck'){
  t+=27179735;
  // Simulate a deadline before any writer request. The next check is
  // scheduled by the real cycle's finally block after durable settlement.
  ctx.waitForBackgroundCompletion=(cycle,epoch)=>hb.waitForBackgroundCompletion(cycle,epoch,{
   now:()=>t,schedule:(fn,ms)=>{t+=ms;queueMicrotask(fn);},cancel(){}});
  assert.equal(await verify(ctx.singleWriterLease,true),false);
  assert.equal(ctx.databaseWriteHealthy,true);
  assert.equal(ctx.writerHeartbeatRetrying,true);
  assert.equal(ctx.lastWriterVerificationAt,90000);
  assert.equal(JSON.parse(fs.readFileSync(file)).phase,'busy');
  release();
  await work;
  await ctx.singleFlightWriterRead.waitForPending(ctx.singleWriterLease);
  assert.equal(ctx.databaseWriteHealthy,true);
  assert.equal(ctx.writerHeartbeatRetrying,false);
  assert.equal(ctx.lastWriterVerificationAt,t);
  assert.equal(reads,2);
  assert.equal(JSON.parse(fs.readFileSync(file)).phase,'idle');
  return;
 }
 const ok=await verify(ctx.singleWriterLease);await work;
 if(db&&(previous||order==='slow-completion')){
  const result=await db.query("SELECT pg_backend_pid() AS pid, EXISTS(SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory' AND classid=1642958133 AND objid=1 AND granted AND mode='ExclusiveLock') AS owned");
  assert.equal(result.rows[0].pid,db.processID);
  assert.equal(result.rows[0].owned,true);
  console.log(order,'same PostgreSQL owner, healthy:',ok,'reads:',reads);
 }
 if(db&&(baseline||order==='event-loop-stall')){
  const proof=await db.query(`SELECT pg_backend_pid() AS pid, EXISTS (
    SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND pid=pg_backend_pid()
     AND classid=1642958133 AND objid=1 AND objsubid=2 AND mode='ExclusiveLock'
  ) AS owned`);
  assert.equal(proof.rows[0].pid,db.processID);
  assert.equal(proof.rows[0].owned,true);
  assert.equal(ctx.databaseWriteHealthy,!baseline);
  console.log(baseline?'Original TEST':'Candidate','same backend still owns writer, healthy:',ok,'reads:',reads);
  if(baseline){
   assert.equal(ok,false);
   assert.equal(reads,1);
   assert.equal(JSON.parse(fs.readFileSync(file)).phase,'busy');
   return;
  }
 }
 assert.equal(ok,!blocked);
 assert.equal(reads,['previous-slow','failed-stage','retained-intent'].includes(order)?1:2);
 assert.equal(JSON.parse(fs.readFileSync(file)).phase,blocked?'busy':'idle');
 assert.equal(ctx.writerHeartbeatRetrying,false);
 assert.equal(fs.readdirSync(root).some(n=>n.includes('diagnostic')),order==='failed-stage');
});
}

// Exercise the on-disk fault latch as well as the watchdog return value.
// A failed shutdown must never be hidden behind an apparent successful wake.
for(const outcome of ['clean','failed-background','failed-request','failed-database','retained-intent','changed-file']){
 test('registered checkpoint across delayed save, wake and shutdown: '+outcome,async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-recheck-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const identity={pid:process.pid,pipe:'ars-pos-'+'3'.repeat(32)},file=path.join(root,checkpointName(identity.pipe));
  let clock=100000,calls=0;
  const writer={async query(){
   if(++calls===1){clock+=27179735;throw Error('Query read timeout');}
   return {rows:[{owned:true}]};
  }};
  const ctx={...hb,Error,console,Date:{now:()=>clock},
   desktopWriterCheckDue:(a,b=clock)=>hb.desktopWriterCheckDue(a,b),
   confirmRegisteredIdleWriterHeartbeat:(p,o)=>hb.confirmRegisteredIdleWriterHeartbeat(p,{...o,now:()=>clock}),
   singleFlightWriterRead:hb.createWriterReadSingleFlight(),manualBackupRunning:false,pendingMutationRequests:1,
   startupGateHeld:false,shutdownRequested:false,writerHeartbeatRetrying:false,lastWriterVerificationAt:99000,
   writerActivityEpoch:1n,backgroundMutationActive:false,backgroundCompletion:undefined,databaseWriteHealthy:true,
   interruptedWriteRequiresReview:false,SINGLE_WRITER_LOCK_CLASS:1642958133,SINGLE_WRITER_LOCK_ID:1,
   singleWriterLease:writer,flagWriterLeaseLoss(){ctx.databaseWriteHealthy=false;ctx.interruptedWriteRequiresReview=true;
    if(outcome==='changed-file')assert.throws(()=>cp.invalidate(),/Desktop checkpoint changed/);
    else cp.invalidate();}};
  const cp=createDesktopSessionCheckpoint({file,identity,mayIdle:()=>ctx.databaseWriteHealthy});
  cp.startupFinished();ctx.desktopCheckpoint=cp;
  const verify=vm.runInNewContext(stripTypeScriptTypes(candidate.slice(candidate.indexOf('const registeredDesktopNeedsWriterCheck='),candidate.indexOf('const stopWriterLeaseWatchdog=')))+'\nverifyWriterRead',ctx);
  const done=cp.enter(outcome.startsWith('failed-')?outcome.slice(7):'database');
  assert.equal(await verify(writer),false);
  assert.equal(ctx.writerHeartbeatRetrying,true);assert.equal(ctx.databaseWriteHealthy,true);
  ctx.pendingMutationRequests=0;
  assert.equal(await verify(writer),false,'Database work outlives the request');
  assert.equal(ctx.writerHeartbeatRetrying,true);
  done(!outcome.startsWith('failed-'));
  if(outcome==='retained-intent')fs.writeFileSync(path.join(root,'commit-intent-test.json'),'{}');
  if(outcome==='changed-file')fs.appendFileSync(file,' ');
  const ok=outcome==='clean';
  assert.equal(await verify(writer),ok);
  assert.equal(ctx.databaseWriteHealthy,ok);
  assert.equal(ctx.interruptedWriteRequiresReview,!ok);
  assert.equal(cp.finishShutdown(ctx.databaseWriteHealthy),ok);
  if(ok)assert.equal(JSON.parse(fs.readFileSync(file)).phase,'drained');
 });
}

// Drive the real pre-commit function, without executing any business SQL.
for(const mode of ['foreground','pending','backup','normal-timeout','transport','denial','clock-reversal','changed-session','changed-cycle','shutdown','second-timeout','second-denial','stale-second','stale-first','already-checking']){
 test('background pre-commit ownership guard: '+mode,async()=>{
  let t=60000,reads=0,losses=0;
  const cycle=hb.createBackgroundCompletion(3n);
  const ctx={Error,Date:{now:()=>t},desktopWriterCheckDue:hb.desktopWriterCheckDue,
   requestScope:new AsyncLocalStorage(),stageScope:new AsyncLocalStorage(),desktopCheckpoint:{},writerActivityEpoch:3n,
   databaseWriteHealthy:true,interruptedWriteRequiresReview:false,backgroundMutationActive:true,
   pendingMutationRequests:mode==='pending'?1:0,manualBackupRunning:mode==='backup',
   shutdownRequested:false,startupGateHeld:false,managedDesktopCheckpoint:false,
   backgroundCompletion:cycle,writerHeartbeatRetrying:mode==='already-checking',
   SINGLE_WRITER_LOCK_CLASS:1,SINGLE_WRITER_LOCK_ID:2,writerCommitReadDeadlineMs:()=>5000,
   registeredDesktopNeedsWriterCheck:()=>t-60000>8000,
   verifyWriterRead(lease,pause){assert.equal(lease,ctx.singleWriterLease);ctx.writerHeartbeatRetrying=pause;},
   flagWriterLeaseLoss(){losses++;ctx.databaseWriteHealthy=false;},invalidateDesktopCheckpoint(){},
   recordWriterLoss(){losses++;},runtimePaths:{root:'unused'},retainManagedWriterFailure(){},
   singleWriterLease:{async query(q){
    assert.match(q.text,/^SELECT EXISTS .*pg_locks.*pg_backend_pid/);
    assert.equal(q.query_timeout,5000);
    reads++;
    if(reads===1){
     t+=mode==='normal-timeout'?5000:mode==='clock-reversal'?-5000:30000;
     if(mode==='transport')throw Object.assign(Error('Query read timeout'),{code:'ECONNRESET'});
     if(mode==='denial'||mode==='stale-first')return {rows:[{owned:mode==='stale-first'}]};
     if(mode==='changed-session')ctx.desktopCheckpoint={};
     throw Error('Query read timeout');
    }
    assert.equal(ctx.writerHeartbeatRetrying,true);
    if(mode==='second-timeout')throw Error('Query read timeout');
    if(mode==='changed-cycle')ctx.backgroundCompletion=hb.createBackgroundCompletion(3n);
    if(mode==='shutdown')ctx.shutdownRequested=true;
    if(mode==='stale-second')t+=30000;
    return {rows:[{owned:mode!=='second-denial'}]};
   }}};
  const probe=vm.runInNewContext(stripTypeScriptTypes(candidate.slice(candidate.indexOf('const assertWriterBeforeCommit ='),candidate.indexOf('const acquireTransactionFence =')))+'\nassertWriterBeforeCommit',ctx);
  const run=()=>mode==='foreground'?probe():ctx.stageScope.run({cycle,open:true,wakeRead:false},probe);
  if(['stale-first','already-checking'].includes(mode)){
   await run();assert.equal(losses,0);assert.equal(ctx.writerHeartbeatRetrying,true);
  }else{
   await assert.rejects(run);assert.equal(losses,1);assert.equal(ctx.databaseWriteHealthy,false);
  }
  assert.equal(reads,['changed-cycle','shutdown','second-timeout','second-denial','stale-second','stale-first','already-checking'].includes(mode)?2:1);
 });
}

// No simulated sleep or clock jump. A local pg deadline is shorter than
// the wake threshold. Never repeat business SQL or reuse another session.
for(const foreground of [false,true])for(const mode of ['success','denied','transport','late','malformed','timeout','epoch','session','shutdown','backup','request','busy','fault','used','changed-proof','lost','closed','early','reversed','concurrent']){
 test('awake '+(foreground?'request':'background')+' lock deadline: '+mode,async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ars-awake-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const identity={pid:process.pid,pipe:'ars-pos-'+'7'.repeat(32)};
  const file=path.join(root,checkpointName(identity.pipe));
  const session=createDesktopSessionCheckpoint({file,identity,mayIdle:()=>ctx.databaseWriteHealthy});
  const cycle=hb.createBackgroundCompletion(7n);
  const stage={cycle,open:true,wakeRead:mode==='used',name:'outstanding-schedules'};
  let now=60000,reads=0,losses=0;
  const ctx={Error,Date:{now:()=>now},...hb,desktopWriterCheckDue:(start,end=now)=>hb.desktopWriterCheckDue(start,end),singleFlightWriterRead:hb.createWriterReadSingleFlight(),requestScope:new AsyncLocalStorage(),stageScope:new AsyncLocalStorage(),
   desktopCheckpoint:session,writerActivityEpoch:7n,backgroundMutationActive:!foreground,backgroundCompletion:foreground?undefined:cycle,
   databaseWriteHealthy:true,interruptedWriteRequiresReview:false,pendingMutationRequests:foreground?1:0,manualBackupRunning:false,
   managedDesktopCheckpoint:true,shutdownRequested:false,startupGateHeld:false,writerHeartbeatRetrying:false,
   lastWriterVerificationAt:now,writerCommitReadDeadlineMs:()=>5000,SINGLE_WRITER_LOCK_CLASS:1,SINGLE_WRITER_LOCK_ID:2,
   flagWriterLeaseLoss(_,err){ctx.lossReason=err?.message;losses++;ctx.databaseWriteHealthy=false;},invalidateDesktopCheckpoint(){},
   recordWriterLoss(){losses++;},runtimePaths:{root},retainManagedWriterFailure(){},
   singleWriterLease:{async query(q){
    assert.match(typeof q==='string'?q:q.text,/^SELECT EXISTS .*pg_locks.*pg_backend_pid/);
    if(typeof q!=='string')assert.equal(q.query_timeout,5000);
    if(++reads===1){
     now+=mode==='early'?10:mode==='reversed'?-100:5000;
     if(mode==='request')ctx.pendingMutationRequests++;
     if(mode==='busy')ctx.writerHeartbeatRetrying=true;
     if(mode==='closed')stage.open=false;
     if(mode==='fault')fs.appendFileSync(file,' ');
     if(mode==='concurrent')ctx.writerActivityEpoch++;
     throw Error('Query read timeout');
    }
    assert.equal(ctx.writerHeartbeatRetrying,true);
    if(reads===2){
     if(mode==='shutdown')ctx.shutdownRequested=true;
     if(mode==='epoch')ctx.writerActivityEpoch++;
     if(mode==='session')ctx.desktopCheckpoint={};
     if(mode==='lost')ctx.singleWriterLease=null;
     if(mode==='backup')ctx.manualBackupRunning=true;
     if(mode==='late')now+=9000;
     if(mode==='changed-proof')fs.appendFileSync(file,' ');
     if(mode==='timeout')throw Error('Query read timeout');
     if(mode==='transport')throw Object.assign(Error('lost'),{code:'ECONNRESET'});
     if(mode==='malformed')return {rows:[]};
     if(mode==='denied')return {rows:[{owned:false}]};
    }
    return {rows:[{owned:true}]};
   }}};
  session.startupFinished();
  const finish=session.enter(foreground?'request':'background');
  const finishDb=foreground?session.enter('database',stage):null;
  const fragment=(a,b)=>candidate.slice(candidate.indexOf(a),candidate.indexOf(b));
  const body=fragment('const registeredDesktopNeedsWriterCheck=','const stopWriterLeaseWatchdog=')+
    fragment('const assertWriterBeforeCommit =','const acquireTransactionFence =');
  const api=vm.runInNewContext(stripTypeScriptTypes(body)+'\n({check:assertWriterBeforeCommit,verify:verifyWriterRead})',ctx);
  const task=(foreground?ctx.requestScope:ctx.stageScope).run(stage,api.check);
  if(mode!=='success'){
   await assert.rejects(task);
   assert.equal(losses,1);
   assert.equal(reads,['request','busy','closed','fault','used','early','reversed','concurrent'].includes(mode)?1:2);
   return;
  }
  await task;
  assert.equal(reads,2);assert.equal(losses,0);assert.equal(ctx.writerHeartbeatRetrying,true);
  assert.equal(await api.verify(ctx.singleWriterLease),false);
  assert.equal(ctx.writerHeartbeatRetrying,true);
  stage.open=false;ctx.backgroundMutationActive=false;ctx.pendingMutationRequests=0;finish(true);
  if(foreground){
   assert.equal(await api.verify(ctx.singleWriterLease),false,'database still active after response');
   assert.equal(ctx.writerHeartbeatRetrying,true);
   finishDb(true);
  }else ctx.settledBackgroundEpoch=7n;
  assert.equal(await api.verify(ctx.singleWriterLease),true,ctx.lossReason);
  assert.equal(ctx.writerHeartbeatRetrying,false);assert.equal(losses,0);
 });
}
