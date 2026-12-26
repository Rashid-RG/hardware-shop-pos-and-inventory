import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {stripTypeScriptTypes} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createDesktopReadinessMonitor} from '../scripts/desktop-connection-presentation.mjs';
import {desktopWriterCheckDue} from '../scripts/writer-heartbeat-recheck.mjs';
import {lookupCheckoutReceipt} from '../src/utils/checkoutOutcome.mjs';

const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8').replace(/\r/g,'');
const code=stripTypeScriptTypes(source.slice(source.indexOf('const assertWriterBeforeCommit ='),source.indexOf('const acquireTransactionFence =')))+'\nassertWriterBeforeCommit';
const ready={ok:true,status:'ready',database:'reachable',sourceOfTruth:'normalized',businessTrafficAllowed:true,operationalReady:true};
const reply=async(body=ready)=>({ok:!!body.ok,json:async()=>body});

test('short Windows sleep drops old replies, rechecks twice and tolerates repeated resume notices',async()=>{
 const shown=[],reads=[];
 const monitor=createDesktopReadinessMonitor({now:()=>12000,show:v=>shown.push(v),
  read:signal=>new Promise(done=>reads.push({signal,done}))});
 const old=monitor.tick();
 monitor.suspend();
 assert.ok(reads[0].signal.aborted);
 await monitor.tick(true);
 assert.equal(reads.length,1);
 const first=monitor.resume();
 const resume=monitor.resume();
 assert.ok(reads[1].signal.aborted);
 reads[0].done(reply());reads[1].done(reply());
 await Promise.all([old,first]);
 assert.deepEqual(shown,['checking']);
 reads[2].done(reply());
 await new Promise(done=>setImmediate(done));
 assert.equal(shown.at(-1),'checking');
 assert.equal(reads.length,4);
 reads[3].done(reply());
 await resume;
 assert.deepEqual(shown,['checking','ready']);
 monitor.dispose();
});
test('missing native resume falls back to polling and never conceals a hold',async()=>{
 let t=12000,reads=0;const shown=[];
 const mon=createDesktopReadinessMonitor({now:()=>t,show:v=>shown.push(v),
  read:()=>++reads===1?reply():reply({database:'recovery-required'})});
 mon.suspend();t+=9000;await mon.tick();
 assert.deepEqual(shown,['checking','recovery-required']);
 mon.suspend();await mon.resume();
 assert.equal(shown.at(-1),'recovery-required');
});
test('Windows broadcasts only trigger local checks',()=>{
 const host=readFileSync(new URL('../scripts/windows-desktop-host.cs',import.meta.url),'utf8');
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.match(host,/0x0218[\s\S]*code == 4 \|\| code == 7 \|\| code == 18/);
 for(const event of ['ars-system-suspend','ars-system-resume']){
  assert.ok(host.includes("new Event('"+event+"')"));
  assert.ok(app.includes("addEventListener('"+event+"'"));
  assert.ok(app.includes("removeEventListener('"+event+"'"));
 }
});
for(const mode of ['fresh','late','timeout','denied','malformed','closed','epoch','competing','reversed','short','transport','lost','missing-proof','shutdown','second-stale','second-denied','second-timeout','used']){
 test('admitted sale lock check / '+mode,async()=>{
  let t=60000,reads=0,losses=0;
  const entry={open:true,wakeRead:mode==='used'};
  const ctx={Error,Date:{now:()=>t},desktopWriterCheckDue,stageScope:new AsyncLocalStorage(),requestScope:new AsyncLocalStorage(),
   desktopCheckpoint:{wakeEvidence:()=>({state:mode==='missing-proof'?'unverified':'active'})},writerActivityEpoch:3n,
   databaseWriteHealthy:true,interruptedWriteRequiresReview:false,backgroundMutationActive:false,
   pendingMutationRequests:1,manualBackupRunning:false,shutdownRequested:false,startupGateHeld:false,managedDesktopCheckpoint:false,
   backgroundCompletion:undefined,writerHeartbeatRetrying:false,writerRecheckPending:undefined,
   SINGLE_WRITER_LOCK_CLASS:1,SINGLE_WRITER_LOCK_ID:2,writerCommitReadDeadlineMs:()=>5000,
   registeredDesktopNeedsWriterCheck:()=>t-60000>8000,
   flagWriterLeaseLoss(){losses++;ctx.databaseWriteHealthy=false;},invalidateDesktopCheckpoint(){},
   recordWriterLoss(){losses++;},runtimePaths:{root:'unused'},retainManagedWriterFailure(){},
   singleWriterLease:{async query(q){
    assert.match(q.text,/^SELECT EXISTS .*pg_locks.*pg_backend_pid/);
    if(++reads===1){
     t+=mode==='short'?5000:mode==='reversed'?-20000:mode==='fresh'?50:30000;
     if(mode==='closed')entry.open=false;
     if(mode==='epoch')ctx.writerActivityEpoch++;
     if(mode==='competing')ctx.pendingMutationRequests++;
     if(mode==='lost')ctx.singleWriterLease=null;
     if(mode==='transport')throw Object.assign(Error('Query read timeout'),{code:'ECONNRESET'});
     if(mode==='timeout'||mode==='short')throw Error('Query read timeout');
     if(mode==='malformed')return {rows:[]};
     return {rows:[{owned:mode!=='denied'}]};
    }
    assert.equal(ctx.writerHeartbeatRetrying,true);
    assert.equal(ctx.writerRecheckPending.client,ctx.singleWriterLease);
    if(mode==='shutdown')ctx.shutdownRequested=true;
    if(mode==='second-stale')t+=30000;
    if(mode==='second-timeout')throw Error('Query read timeout');
    return {rows:[{owned:mode!=='second-denied'}]};
   }}};
  const run=()=>ctx.requestScope.run(entry,vm.runInNewContext(code,ctx));
  if(['fresh','late','timeout'].includes(mode)){
   await run();assert.equal(losses,0);assert.equal(ctx.writerHeartbeatRetrying,mode!=='fresh');
  }else{await assert.rejects(run);assert.equal(losses,1);}
  assert.equal(reads,['late','timeout','shutdown','second-stale','second-denied','second-timeout'].includes(mode)?2:1);
 });
}
test('only an exact saved receipt may confirm the invoice, no mutation or automatic replay',async()=>{
 const requestId=randomUUID(),body=JSON.stringify({requestId,customerName:'Example',quantity:3});
 for(const mode of ['exact','aborted','other','uncertain','unavailable','offline']){
  const controller=new AbortController();
  let call;
  const ref=await lookupCheckoutReceipt(body,async(url,options)=>{
   call={url,...options};
   if(mode==='offline')throw Error('offline');
   return {ok:mode!=='unavailable',json:async()=>{
    if(mode==='aborted')controller.abort();
    return {id:'tx-'+(mode==='other'?randomUUID():requestId),invoiceNumber:'EX-1',state:mode==='uncertain'?'unconfirmed':'saved'};
   }};
  },controller.signal);
  assert.equal(call.url,'/api/transactions/checkout-outcome');
  assert.equal(call.method,'GET');assert.equal(call.cache,'no-store');assert.equal(call.body,undefined);
  assert.equal(call.headers['X-ARS-Request-Hash'],createHash('sha256').update(body).digest('hex'));
  assert.equal(call.headers['X-ARS-Request-Id'],requestId);
  assert.equal(ref,mode==='exact'?'EX-1':null);
 }
});
