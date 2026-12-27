import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import * as heartbeat from '../scripts/writer-heartbeat-recheck.mjs';

// Exercise the server's actual admission/single-flight glue with controlled
// session replies. No live database, network, license, or credentials.
const source=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const from=source.indexOf('const registeredDesktopNeedsWriterCheck=');
const to=source.indexOf('const stopWriterLeaseWatchdog=',from);
assert.ok(from>0&&to>from);
const js=stripTypeScriptTypes(source.slice(from,to))+'\nverifyWriterRead';
function setup({due=true,busy=true}={}){
 let time=100000,calls=0,losses=0,reads=[],onTick=()=>{},onRead=()=>true;
 const digest='a'.repeat(64);
 const writer={async query(sql){
   assert.match(sql,/^SELECT EXISTS/);assert.match(sql,/pid=pg_backend_pid/);
   reads.push({active:c.backgroundMutationActive,paused:c.writerHeartbeatRetrying});
   const owned=await onRead(++calls);
   return {rows:[{owned}]};
 }};
 const c={Error,...heartbeat,desktopWriterCheckDue:(a,b=time)=>heartbeat.desktopWriterCheckDue(a,b),Date:{now:()=>time},console:{warn(){}},
  singleFlightWriterRead:heartbeat.createWriterReadSingleFlight(),singleWriterLease:writer,
  desktopCheckpoint:{wakeEvidence:()=>c.fault||c.unresolvedCommit?{state:'unverified'}:
   c.databaseActive?{state:'active'}:{state:'settled',digest:c.changedDigest??digest},
   observeBeforeWriterLoss:()=>c.backgroundMutationActive||c.fault?{activity:'unsettled-or-unknown'}:{activity:'idle-observed',checkpointDigest:digest}},
  databaseWriteHealthy:true,interruptedWriteRequiresReview:false,shutdownRequested:false,
  startupGateHeld:false,manualBackupRunning:false,pendingMutationRequests:0,backgroundMutationActive:busy,
  backgroundCompletion:heartbeat.createBackgroundCompletion(3n),settledBackgroundEpoch:undefined,writerActivityEpoch:3n,writerHeartbeatRetrying:false,lastWriterVerificationAt:due?1000:99000,
  SINGLE_WRITER_LOCK_CLASS:1642958133,SINGLE_WRITER_LOCK_ID:1,
  flagWriterLeaseLoss(client,error){c.failure=error.message;if(c.singleWriterLease===client){losses++;c.interruptedWriteRequiresReview=true;c.databaseWriteHealthy=false;}},
  waitForBackgroundCompletion:async(cycle,epoch)=>{
   // Drive the actual completion signal and deadline without sleeping.
   for(let i=0;i<2&&c.backgroundMutationActive;i++)onTick();
   if(!c.backgroundMutationActive){
    c.settledBackgroundEpoch??=3n;
    cycle.finish(!c.fault);
   }
   return heartbeat.waitForBackgroundCompletion(cycle,epoch,{
    now:()=>time,schedule:fn=>queueMicrotask(fn),cancel(){}});
  },
  confirmRegisteredIdleWriterHeartbeat:(p,o)=>heartbeat.confirmRegisteredIdleWriterHeartbeat(p,{...o,now:()=>time,wait:async ms=>{time+=ms;}})
 };
 const run=vm.runInNewContext(js,c);
 return {c,reads,check:()=>run(writer,due),losses:()=>losses,setTick:f=>onTick=f,setRead:f=>onRead=f,advance:ms=>time+=ms};
}
const timeout=()=>{throw Error('Query read timeout');};
test('wake waits for the prior background stage to settle before starting a writer read',async()=>{
 const f=setup();f.setTick(()=>{assert.equal(f.c.writerHeartbeatRetrying,true);f.c.backgroundMutationActive=false;});
 f.setRead(n=>n===1?timeout():true);
 const a=f.check(),b=f.check();assert.equal(a,b);
 assert.equal(await a,true);assert.equal(f.losses(),0);assert.equal(f.reads.length,2);
 assert.ok(f.reads.every(x=>!x.active&&x.paused));assert.equal(f.c.writerHeartbeatRetrying,false);
});
test('discard a positive answer across suspend, demand a fresh idle proof on the same writer',async()=>{
 const f=setup({due:false});f.setRead(n=>{if(n===1){f.advance(60000);f.c.backgroundMutationActive=false;}return true;});
 assert.equal(await f.check(),true);assert.equal(f.reads.length,2);assert.equal(f.reads[1].paused,true);
});
test('a stale positive alone cannot reopen billing',async()=>{
 for(const reason of ['denied','ended','timeout','fault','activity','still-busy','clock-back','second-gap','new-activity']){
  const f=setup({due:false});f.setRead(n=>{
   if(n===1){f.advance(reason==='clock-back'?-1000:60000);f.c.backgroundMutationActive=reason==='still-busy';
    if(reason==='fault')f.c.fault=true;if(reason==='activity')f.c.writerActivityEpoch++;return true;}
   if(reason==='ended')throw Error('terminated');
   if(reason==='timeout')timeout();
   if(reason==='second-gap')f.advance(60000);
   if(reason==='new-activity')f.c.writerActivityEpoch++;
   return reason!=='denied';
  });
  assert.equal(await f.check(),false,reason);const temporary=['timeout','still-busy'].includes(reason);
  assert.equal(f.losses(),temporary?0:1,reason);assert.equal(f.c.writerHeartbeatRetrying,temporary,reason);
  assert.ok(f.reads.length<=2);
 }
});
test('an actual failed read during background work never gets retried as idle',async()=>{
 for(const fail of [timeout,()=>false,()=>{throw Error('terminated');}]){
  const f=setup({due:false});f.setRead(()=>{f.advance(60000);f.c.backgroundMutationActive=false;return fail();});
  assert.equal(await f.check(),false);assert.equal(f.reads.length,1);assert.equal(f.losses(),1);
 }
});
test('a slow background job stays paused across deadlines and requires its own settlement',async()=>{
 const f=setup();let ticks=0;f.setTick(()=>assert.ok(++ticks<=40));f.setRead(timeout);
 assert.equal(await f.check(),false);assert.equal(f.reads.length,1);assert.equal(f.losses(),0);
 assert.equal(f.c.writerHeartbeatRetrying,true);
 for(let n=0;n<12;n++)assert.equal(await f.check(),false);
 assert.equal(f.losses(),0);assert.equal(f.c.writerHeartbeatRetrying,true);
 assert.equal(f.reads.length,13);
 f.setRead(()=>true);
 assert.equal(await f.check(),false,'ownership alone cannot release an unfinished job');
 f.c.backgroundMutationActive=false;f.c.settledBackgroundEpoch=3n;f.c.backgroundCompletion.finish(true);
 assert.equal(await f.check(),true);assert.equal(f.losses(),0);
 assert.equal(f.c.writerHeartbeatRetrying,false);
});
test('a changed session or unsafe state blocks the fresh read during settlement',async()=>{
 for(const state of [{shutdownRequested:true},{desktopCheckpoint:null},{singleWriterLease:null},{databaseWriteHealthy:false},{interruptedWriteRequiresReview:true},{pendingMutationRequests:1},{manualBackupRunning:true},{startupGateHeld:true}]){
  const f=setup({due:false});f.setRead(()=>{f.advance(60000);return true;});
  f.setTick(()=>Object.assign(f.c,state,{backgroundMutationActive:false}));
  assert.equal(await f.check(),false);assert.equal(f.reads.length,1);
 }
});
test('ordinary fast background heartbeat does not pause or wait',async()=>{
 const f=setup({due:false});let ticks=0;f.setTick(()=>ticks++);
 assert.equal(await f.check(),true);assert.equal(ticks,0);
 assert.deepEqual(f.reads,[{active:true,paused:false}]);
});
test('changed activity during the initial wait cannot authorize a new read',async()=>{
 const f=setup();f.setTick(()=>{f.c.writerActivityEpoch++;f.c.backgroundMutationActive=false;});
 assert.equal(await f.check(),false);assert.equal(f.reads.length,0);
 assert.equal(f.c.lastWriterVerificationAt,1000);
});
test('overdue heartbeat timer runs before queued background completion on resume',async()=>{
 const f=setup({due:false});let ticks=0;
 f.setRead(n=>{if(n===1){f.advance(27179735);timeout();}return true;});
 f.setTick(()=>{assert.equal(f.c.writerHeartbeatRetrying,true);if(++ticks===2)f.c.backgroundMutationActive=false;});
 assert.equal(await f.check(),true);assert.equal(f.losses(),0);
 assert.deepEqual(f.reads,[{active:true,paused:false},{active:false,paused:true}]);
});
test('no automatic recovery from a short timeout, busy state, failed task, changed proof or failed fresh read',async()=>{
 for(const reason of ['ordinary','stuck','failed','changed','denied','timeout','replaced','commit','request']){
  const f=setup({due:false});
  f.setRead(n=>{
   if(n===1){f.advance(reason==='ordinary'?5000:27179735);timeout();}
   if(reason==='changed')f.c.desktopCheckpoint.observeBeforeWriterLoss=()=>({activity:'idle-observed',checkpointDigest:'b'.repeat(64)});
   if(reason==='timeout')timeout();
   return reason!=='denied';
  });
  f.setTick(()=>{
   if(reason!=='stuck')f.c.backgroundMutationActive=false;
   if(reason==='failed')f.c.fault=true;
   if(reason==='replaced')f.c.singleWriterLease=null;
   if(reason==='commit')f.c.interruptedWriteRequiresReview=true;
   if(reason==='request')f.c.writerActivityEpoch++;
  });
  assert.equal(await f.check(),false,reason);
  assert.equal(f.reads.length,['changed','denied','timeout'].includes(reason)?2:1,reason);
  assert.equal(f.c.lastWriterVerificationAt,99000);
 }
});
test('settlement before overdue timer needs the same cycle receipt and fresh ownership',async()=>{
 for(const mode of ['success','other-cycle','fault','denial','changed-epoch','short']){
  const f=setup({due:false});
  f.setRead(n=>{
   if(n===1){
    f.advance(mode==='short'?5000:27179735);
    f.c.backgroundMutationActive=false;
    f.c.settledBackgroundEpoch=mode==='other-cycle'?2n:3n;
    if(mode==='fault')f.c.fault=true;
    if(mode==='changed-epoch')f.c.writerActivityEpoch++;
    timeout();
   }
   return mode!=='denial';
  });
  assert.equal(await f.check(),mode==='success',mode);
  assert.equal(f.reads.length,['success','denial'].includes(mode)?2:1,mode);
 }
});

test('completed work without the exact receipt cannot authorize a stale positive',async()=>{
 for(const mode of ['replaced','mismatch','missing','failed']){
  const f=setup({due:false});
  f.setRead(()=>{f.advance(27179735);return true;});
  f.c.waitForBackgroundCompletion=async(cycle,epoch)=>{
   assert.equal(f.c.writerHeartbeatRetrying,true);
   f.c.backgroundMutationActive=false;
   if(mode==='replaced')f.c.backgroundCompletion=heartbeat.createBackgroundCompletion(epoch);
   if(mode!=='missing')f.c.settledBackgroundEpoch=mode==='mismatch'?epoch-1n:epoch;
   cycle.finish(mode!=='failed');
   return heartbeat.waitForBackgroundCompletion(cycle,epoch);
  };
  assert.equal(await f.check(),false,mode);
  assert.equal(f.reads.length,1);
  assert.equal(f.c.failure,'Wake background unverified');
 }
});
test('a fresh negative reply is identified even after a suspended timeout',async()=>{
 const f=setup({due:false});
 f.setRead(n=>{if(n===1){f.advance(27179735);timeout();}return false;});
 f.setTick(()=>{f.c.backgroundMutationActive=false;});
 assert.equal(await f.check(),false);
 assert.equal(f.c.failure,'Writer lock absent');
 assert.equal(f.reads.length,2);
});
test('same-cycle completion has one deadline and does not cancel or replay late work',async()=>{
 const create=()=>heartbeat.createBackgroundCompletion(5n);
 for(const elapsed of [0,3200,14999,15000,27179735,-5]){
  let t=100,clears=0;
  const c=create();
  const result=heartbeat.waitForBackgroundCompletion(c,5n,{now:()=>t,
   schedule:(_,ms)=>{assert.equal(ms,15000);return 4;},
   cancel:id=>{assert.equal(id,4);clears++;}});
  t+=elapsed;
  c.finish(true);
  assert.equal(await result,elapsed>=0&&elapsed<15000?'finished':'expired');
  assert.equal(clears,1);
 }
 const c=create();
 let fire;
 const overdue=heartbeat.waitForBackgroundCompletion(c,5n,{schedule:fn=>{fire=fn;},cancel(){}});
 fire();
 assert.equal(await overdue,'expired');
 c.finish(false);c.finish(true);
 assert.equal(await c.done,false);
 assert.equal(await overdue,'expired');
 assert.equal(await heartbeat.waitForBackgroundCompletion(c,7n),'unverified');
});
test('a slow task alone keeps billing paused without a writer-loss incident',async()=>{
 for(const mode of ['success','missing-receipt','wrong-cycle','fault','denied','stale','replaced']){
  const f=setup();
  for(let i=0;i<3;i++){
   assert.equal(await f.check(),false);
   assert.equal(f.c.writerHeartbeatRetrying,true);
   assert.equal(f.c.lastWriterVerificationAt,1000);
   assert.equal(f.losses(),0);
   assert.equal(f.reads.length,i+1);
  }
  assert.ok(f.reads.every(r=>r.active&&r.paused));
  f.c.backgroundMutationActive=false;
  if(mode!=='missing-receipt')f.c.settledBackgroundEpoch=mode==='wrong-cycle'?2n:3n;
  if(mode==='fault')f.c.fault=true;
  f.c.backgroundCompletion.finish(mode!=='fault');
  f.setRead(()=>{
   if(mode==='replaced')f.c.backgroundCompletion=heartbeat.createBackgroundCompletion(3n);
   if(mode==='stale')f.c.writerActivityEpoch++;
   return mode!=='denied';
  });
  assert.equal(await f.check(),mode==='success',mode);
  assert.equal(f.losses(),mode==='success'?0:1,mode);
  assert.equal(f.c.writerHeartbeatRetrying,false);
  if(mode==='success'){
   assert.deepEqual(f.reads[3],{active:false,paused:true});
   assert.equal(f.c.backgroundCompletion.waitingForWake,false);
  }
 }
});
test('shutdown before the first read does not fabricate a writer loss',async()=>{
 const f=setup();f.setTick(()=>{f.c.shutdownRequested=true;f.c.backgroundMutationActive=false;});
 assert.equal(await f.check(),false);
 assert.equal(f.losses(),0);
 assert.equal(f.reads.length,0);
});

for(const operation of ['save','manual-backup','background']){
 for(const trigger of ['stale','timeout']){
  test(operation+' during '+trigger+' pauses until the same writer proves settlement',async()=>{
   const f=setup({due:false,busy:operation==='background'});
   f.c.pendingMutationRequests=operation==='save'?1:0;
   f.c.manualBackupRunning=operation==='manual-backup';
   f.setRead(n=>{if(n===1){if(trigger==='timeout')timeout();f.advance(27179735);}return true;});
   assert.equal(await f.check(),false);
   assert.equal(f.c.writerHeartbeatRetrying,true);
   assert.equal(f.losses(),0);
   assert.equal(await f.check(),false);
   assert.equal(f.c.lastWriterVerificationAt,99000);
   f.c.pendingMutationRequests=0;f.c.manualBackupRunning=false;
   if(f.c.backgroundMutationActive){
    f.c.backgroundMutationActive=false;f.c.settledBackgroundEpoch=3n;
    f.c.backgroundCompletion.finish(true);
   }
   assert.equal(await f.check(),true);
   assert.equal(f.c.writerHeartbeatRetrying,false);
   assert.equal(f.losses(),0);
   assert.ok(f.reads.slice(1).every(x=>x.paused));
  });
 }
}
test('a task settling during a probe needs a further fresh check',async()=>{
 const f=setup({busy:false,due:false});f.c.pendingMutationRequests=1;
 f.setRead(n=>{if(n===1)timeout();if(n===2)f.c.pendingMutationRequests=0;return true;});
 assert.equal(await f.check(),false);
 assert.equal(await f.check(),false);
 assert.equal(f.c.writerHeartbeatRetrying,true);
 assert.equal(await f.check(),true);
 assert.equal(f.reads.length,3);
});
test('no recheck can bless changed, incomplete or failed work or a clock reversal',async()=>{
 for(const reason of ['epoch','digest','fault','unresolvedCommit','denied','lost','clock','startup','session','cycle','failure-during-timeout']){
  const f=setup({busy:false,due:false});
  f.c.pendingMutationRequests=1;f.setRead(timeout);
  assert.equal(await f.check(),false);
  assert.equal(f.c.writerHeartbeatRetrying,true);
  f.c.pendingMutationRequests=0;
  f.setRead(()=>{
   if(reason==='epoch')f.c.writerActivityEpoch++;
   if(reason==='digest')f.c.changedDigest='b'.repeat(64);
   if(reason==='session')f.c.desktopCheckpoint={...f.c.desktopCheckpoint};
   if(reason==='cycle')f.c.backgroundCompletion=heartbeat.createBackgroundCompletion(3n);
   if(reason==='clock')f.advance(-5000);
   if(reason==='startup')f.c.startupGateHeld=true;
   if(reason==='lost')throw Error('terminated');
   if(reason==='failure-during-timeout'){f.c.fault=true;timeout();}
   if(['fault','unresolvedCommit'].includes(reason))f.c[reason]=true;
   return reason!=='denied';
  });
  assert.equal(await f.check(),false,reason);assert.equal(f.losses(),1,reason);
  assert.equal(f.c.lastWriterVerificationAt,99000,reason);
 }
});

test('idle timeouts beyond the wake window never become a durable incident on their own',async()=>{
 for(const mode of ['resume','negative','transport','coded-timeout','other-checkpoint','epoch','commit']){
  const f=setup({busy:false});
  f.c.desktopCheckpoint.peekSettledCheckpoint=()=>({checkpointDigest:'a'.repeat(64)});
  f.setRead(timeout);
  assert.equal(await f.check(),false);
  assert.equal(f.c.writerHeartbeatRetrying,true);
  const early=f.reads.length;
  for(let i=0;i<10;i++){
   assert.equal(await f.check(),false);assert.equal(f.losses(),0);
   assert.equal(f.reads.length,early+i+1);
  }
  f.setRead(()=>{
   if(mode==='negative')return false;
   if(mode==='transport')throw Error('Connection terminated');
   if(mode==='coded-timeout')throw Object.assign(Error('Query read timeout'),{code:'ECONNRESET'});
   if(mode==='other-checkpoint')f.c.changedDigest='b'.repeat(64);
   if(mode==='epoch')f.c.writerActivityEpoch++;
   if(mode==='commit')f.c.unresolvedCommit=true;
   return true;
  });
  assert.equal(await f.check(),mode==='resume',mode);
  assert.equal(f.losses(),mode==='resume'?0:1,mode);
  if(mode==='resume')assert.equal(f.c.writerHeartbeatRetrying,false);
 }
});
