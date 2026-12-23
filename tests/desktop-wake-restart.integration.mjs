// TEST only. Run the actual server watchdog and early API checks without booting
// the ERP. Replace the timer, desktop checkpoint and incident persistence only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
import {execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {confirmIdleWriterHeartbeat,confirmRegisteredIdleWriterHeartbeat,createWriterReadSingleFlight,desktopWriterCheckDue} from '../scripts/writer-heartbeat-recheck.mjs';

const source=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
function section(from,to){
 const start=source.indexOf(from),end=source.indexOf(to,start+from.length);
 assert.ok(start>=0&&end>start,from);
 return source.slice(start,end);
}
const watchdog=section('const registeredDesktopNeedsWriterCheck=', 'let nativeCoordinator:');
const admission=section('// Body parsing may span a suspend/resume interval.', '// Browser authorization is isolated');
const listeners=section('let connectionLost = false;', 'await client.connect();').split('  try {')[0];
const keys=[7180353,53152];

function desktop(client){
 let clock=Date.now(),tick,refreshes=0,losses=0,reads=0;
 const context={
  client,singleWriterLease:client,SINGLE_WRITER_LOCK_CLASS:keys[0],SINGLE_WRITER_LOCK_ID:keys[1],
  singleFlightWriterRead:createWriterReadSingleFlight(),desktopWriterCheckDue:last=>desktopWriterCheckDue(last,clock),
  confirmIdleWriterHeartbeat,
  confirmRegisteredIdleWriterHeartbeat:(probe,opts)=>confirmRegisteredIdleWriterHeartbeat(
   ()=>{reads++;return probe();},{...opts,now:()=>clock}),
  Date:{now:()=>clock},setInterval:fn=>{tick=fn;return {unref(){}};},clearInterval(){},
  desktopCheckpoint:{
   observeBeforeWriterLoss:()=>({activity:'idle-observed',checkpointDigest:'a'.repeat(64)}),
   refreshSettledAfterWriterVerification:()=>{refreshes++;}
  },
  databaseWriteHealthy:true,interruptedWriteRequiresReview:false,shutdownRequested:false,
  startupGateHeld:false,pendingMutationRequests:0,backgroundMutationActive:false,manualBackupRunning:false,
  writerHeartbeatRetrying:false,writerActivityEpoch:0n,lastWriterVerificationAt:0,writerLeaseWatchdog:null,
  continuityStartupRetry:undefined,captureCurrentIdleProjection(){},
  flagWriterLeaseLoss(who){
   assert.equal(who,client);
   losses++;
   context.databaseWriteHealthy=false;
   context.interruptedWriteRequiresReview=true;
  }
 };
 runInNewContext(stripTypeScriptTypes(watchdog+'\n'+listeners+
  '\nstartWriterLeaseWatchdog(client); globalThis.admit=(req,res)=>{\n'+admission+'\nreturn "past-wake-guard";};'),context);
 const request=()=>context.admit({method:'POST',path:'/checkout'},{
  status(code){assert.equal(code,503);return this;},set(){return this;},json(body){return body.code;}
 });
 return {request,tick,wake(){clock+=12*3600000;},stats:()=>({reads,refreshes,losses})};
}

async function cycles(client){
 const app=desktop(client);
 for(let n=1;n<=30;n++){
  app.wake();
  // Alternate foreground-first and timer-first wakeups. Simulate repeated
  // watchdog ticks before the outstanding ownership read can settle.
  if(n%2===0)app.tick();
  assert.equal(app.request(),'DATABASE_CONNECTION_CHECKING');
  for(let i=0;i<10;i++)app.tick();
  assert.equal(app.request(),'DATABASE_CONNECTION_CHECKING');
  for(let i=0;i<200&&app.request()==='DATABASE_CONNECTION_CHECKING';i++)await wait(10);
  assert.equal(app.request(),'past-wake-guard');
  assert.deepEqual(app.stats(),{reads:n,refreshes:Math.floor(n/2),losses:0});
 }
 return app;
}

test('30 overnight clock gaps share one probe each and deny a lost lock',async()=>{
 const {EventEmitter}=await import('node:events');
 const client=new EventEmitter();
 let owned=true;
 client.query=async()=>({rows:[{owned}]});
 const app=await cycles(client);
 owned=false;
 app.wake();
 assert.equal(app.request(),'DATABASE_CONNECTION_CHECKING');
 await wait(10);
 assert.equal(app.request(),'DATABASE_RECOVERY_REQUIRED');
 assert.equal(app.stats().losses,1);
});

test('private PostgreSQL restart rolls back unfinished payment and cannot revive the original writer',{timeout:90000},async t=>{
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REF!=='refs/heads/codex/windows-erp-resume-test'
   ||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.ARS_WAKE_RESTART_CI!=='1')
  throw Error('Requires the hosted TEST workflow');
 const {default:pg}=await import('pg');
 const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:30000}).trim();
 const password=randomUUID();
 const id=docker('run','--pull=never','-d','-p','127.0.0.1::5432','-e','POSTGRES_PASSWORD='+password,
  '-e','POSTGRES_DB=wake_ci','postgres:16-alpine');
 assert.match(id,/^[a-f0-9]{64}$/);
 const clients=[];
 t.after(async()=>{
  try{await Promise.allSettled(clients.map(c=>c.end()));}
  finally{docker('rm','-f','-v',id);}
 });
 let address=docker('port',id,'5432/tcp');
 assert.match(address,/^127\.0\.0\.1:\d+$/);
 async function connect(){
  for(let i=0;i<80;i++){
   const client=new pg.Client({host:'127.0.0.1',port:Number(address.split(':')[1]),user:'postgres',
    password,database:'wake_ci',connectionTimeoutMillis:1000,query_timeout:5000});
   try{await client.connect();}
   catch(error){await client.end().catch(()=>{});if(i===79)throw error;await wait(250);continue;}
   clients.push(client);
   return client;
  }
 }
 const writer=await connect();
 await writer.query('SELECT pg_advisory_lock($1::int,$2::int)',keys);
 const cashier=await connect();
 let disconnected=false;
 cashier.on('error',()=>{disconnected=true;});
 await cashier.query("CREATE TABLE payments(id text primary key, amount integer); INSERT INTO payments VALUES ('settled',100)");
 const app=await cycles(writer);
 await cashier.query("BEGIN; INSERT INTO payments VALUES ('unfinished',200)");
 assert.equal((await cashier.query('SELECT count(*)::int AS n FROM payments')).rows[0].n,2);
 // The only restart target is the container created above in this test.
 docker('restart',id);
 address=docker('port',id,'5432/tcp');
 assert.match(address,/^127\.0\.0\.1:\d+$/);
 const observer=await connect();
 for(let i=0;i<100&&(!app.stats().losses||!disconnected);i++)await wait(20);
 assert.ok(disconnected&&app.stats().losses>0);
 app.wake();
 app.tick();
 assert.equal(app.request(),'DATABASE_RECOVERY_REQUIRED');
 assert.equal(app.stats().reads,30);
 assert.deepEqual((await observer.query('SELECT * FROM payments')).rows,[{id:'settled',amount:100}]);
});
