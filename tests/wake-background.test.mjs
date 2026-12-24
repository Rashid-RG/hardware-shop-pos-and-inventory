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
  desktopCheckpoint:{observeBeforeWriterLoss:()=>c.backgroundMutationActive||c.fault?{activity:'unsettled-or-unknown'}:{activity:'idle-observed',checkpointDigest:digest}},
  databaseWriteHealthy:true,interruptedWriteRequiresReview:false,shutdownRequested:false,
  startupGateHeld:false,manualBackupRunning:false,pendingMutationRequests:0,backgroundMutationActive:busy,
  settledBackgroundEpoch:undefined,writerActivityEpoch:3n,writerHeartbeatRetrying:false,lastWriterVerificationAt:due?1000:99000,
  SINGLE_WRITER_LOCK_CLASS:1642958133,SINGLE_WRITER_LOCK_ID:1,
  flagWriterLeaseLoss(client){if(c.singleWriterLease===client){losses++;c.interruptedWriteRequiresReview=true;c.databaseWriteHealthy=false;}},
  setTimeout(fn,ms){time+=ms;onTick();queueMicrotask(fn);},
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
  assert.equal(await f.check(),false,reason);assert.equal(f.losses(),1,reason);assert.ok(f.reads.length<=2);
 }
});
test('an actual failed read during background work never gets retried as idle',async()=>{
 for(const fail of [timeout,()=>false,()=>{throw Error('terminated');}]){
  const f=setup({due:false});f.setRead(()=>{f.advance(60000);f.c.backgroundMutationActive=false;return fail();});
  assert.equal(await f.check(),false);assert.equal(f.reads.length,1);assert.equal(f.losses(),1);
 }
});
test('no unbounded wait and no extra tries for a stuck background job',async()=>{
 const f=setup();let ticks=0;f.setTick(()=>assert.ok(++ticks<=40));f.setRead(timeout);
 assert.equal(await f.check(),false);assert.equal(f.reads.length,1);assert.equal(f.losses(),1);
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
