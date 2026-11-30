// Real compiled POS startup on the private native Windows CI cluster.
import assert from 'node:assert/strict';
import pg from 'pg';
import {spawn,fork} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {waitForInstalledRelease} from './verify-installed-release-readiness.mjs';
if(process.platform!=='win32'||process.env.ARS_NATIVE_CI!=='disposable-windows-runner'||process.env.DATABASE_URL!=='postgresql://restore_admin@127.0.0.1:55433/ars_native_ci'||process.env.PORT!=='30123'||process.env.ARS_LISTEN_HOST!=='127.0.0.1')throw Error('Private Windows native startup fixture required.');
const connectionString=process.env.DATABASE_URL;
const trace=stage=>console.log('Native startup probe: '+stage);
const observeExit=child=>new Promise((resolve,reject)=>{
 child.once('exit',(code,signal)=>resolve({code,signal}));
 child.once('error',reject);
});
async function boundedExit(child,exited){
 let timer;
 try{return await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Native fixture process exit was not observed.')),10000);})]);}
 finally{clearTimeout(timer);child.stderr?.destroy();if(child.connected)child.disconnect();child.unref();}
}
trace('ordinary startup test started');
const blocker=new pg.Client({connectionString,query_timeout:5000}),observer=new pg.Client({connectionString,query_timeout:5000});
const lock=async id=>(await observer.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired;
let child,closed,transaction=false,stderr='';
try{
 await blocker.connect();await observer.connect();
 await blocker.query('BEGIN');transaction=true;
 await blocker.query('LOCK TABLE public.purchase_order_items IN ACCESS EXCLUSIVE MODE');
 child=spawn(process.execPath,['dist/server.cjs'],{env:process.env,stdio:['ignore','ignore','pipe'],windowsHide:true});
 child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-8000);});
 child.on('error',()=>{});
 closed=observeExit(child);closed.catch(()=>{});
 let observed=false;
 for(let i=0;i<240;i++){
  if(child.exitCode!==null||child.signalCode!==null)throw Error('Native startup exited: '+stderr);
  const {rows:[r]}=await observer.query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='relation' AND relation='public.purchase_order_items'::regclass AND NOT granted) AS waiting, EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=1642958133 AND objid IN (1,2) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) GROUP BY pid HAVING count(DISTINCT objid)=2) AS protected");
  if(r.waiting){assert.equal(r.protected,true,'Real POS must retain gate and writer while schema migration waits');observed=true;break;}
  await delay(125);
 }
 assert.equal(observed,true,'Blocked real schema initialization not observed');
 assert.equal(await lock(2),false,'Competing transition blocked');
 assert.equal(await lock(1),false,'Competing writer blocked');
 await blocker.query('ROLLBACK');transaction=false;
 const version=JSON.parse(await readFile('package.json','utf8')).version;
 await waitForInstalledRelease(version,child.pid,{port:30123,timeoutMs:90000,assertActive:async()=>{assert.equal(child.exitCode,null);assert.equal(child.signalCode,null);}});
 assert.equal(await lock(2),true,'Startup transition gate released at readiness');
 await observer.query('SELECT pg_advisory_unlock(1642958133,2)');
 assert.equal(await lock(1),false,'Running POS retains writer lease');
 console.log('Real native POS held transition gate throughout blocked schema initialization, then became ready with writer retained.');
}finally{
 if(transaction)await blocker.query('ROLLBACK').catch(()=>{});
 if(child&&child.exitCode===null&&child.signalCode===null)child.kill();
 if(closed)await boundedExit(child,closed);
 await Promise.allSettled([blocker.end(),observer.end()]);
}

 // Second scenario: actual compiled POS receives its private startup grant
 // while a separate PostgreSQL session continuously owns the transition gate.
for(const failure of ['ipc-disconnect','database-gate-loss']){
trace('protected handoff test started: '+failure);
const coordinator=new pg.Client({connectionString,query_timeout:5000});
const contender=new pg.Client({connectionString,query_timeout:5000});
let candidate,exit,deadline;
try{
 await coordinator.connect();await contender.connect();
 for(const id of [2,1,3]){
  assert.equal((await coordinator.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired,true);
 }
 const owner=(await coordinator.query('SELECT pg_backend_pid() AS pid,backend_start::text AS started FROM pg_stat_activity WHERE pid=pg_backend_pid()')).rows[0];
 const version=JSON.parse(await readFile('package.json','utf8')).version;
 const digest=createHash('sha256').update(await readFile('dist/server.cjs')).digest('hex');
 const token=randomBytes(32).toString('hex');
 candidate=fork('dist/server.cjs',[],{execArgv:[],env:{...process.env,ARS_CI_PROTECTED_STARTUP:'1'},stdio:['ignore','ignore','pipe','ipc'],windowsHide:true});
 let errorText='';candidate.stderr.on('data',b=>{errorText=(errorText+b.toString()).slice(-8000);});
 candidate.on('error',()=>{});
 exit=observeExit(candidate);exit.catch(()=>{});
 const assertGate=async()=>{
  const r=await contender.query('SELECT pg_try_advisory_lock(1642958133,2) AS acquired');
  assert.equal(r.rows[0].acquired,false,'Coordinator gate must remain held');
  assert.equal(candidate.exitCode,null,errorText);
  assert.equal(candidate.signalCode,null,errorText);
 };
 await new Promise((resolve,reject)=>{
  let phase='ready';
  deadline=setTimeout(()=>reject(Error('Native private startup proof timed out: '+errorText)),20000);
  candidate.once('exit',()=>reject(Error('Native handoff server exited: '+errorText)));
  candidate.on('message',async m=>{
   try{
    if(phase==='ready'){
     assert.deepEqual(m,{schema:1,type:'ready-for-challenge',pid:candidate.pid,version,digest});
     phase='proof';trace('child IPC receiver ready');
     candidate.send({schema:1,type:'challenge',token,pid:candidate.pid,version,digest},error=>{if(error)reject(error);});
     return;
    }
    assert.equal(phase,'proof');phase='transferring';
    assert.deepEqual(m,{schema:1,type:'proof',token,pid:candidate.pid,version,digest});
    trace('private proof verified');
    await assertGate();
    for(const id of [3,1])assert.equal((await coordinator.query('SELECT pg_advisory_unlock(1642958133,$1::integer) AS released',[id])).rows[0].released,true);
    await assertGate();
    candidate.send({schema:1,type:'accepted',token,owner},error=>error?reject(error):resolve());
   }catch(error){reject(error);}
  });
 });
 clearTimeout(deadline);
 trace('writer transfer accepted');
 await waitForInstalledRelease(version,candidate.pid,{port:30123,timeoutMs:90000,assertActive:assertGate});
 assert.equal((await contender.query('SELECT pg_try_advisory_lock(1642958133,1) AS acquired')).rows[0].acquired,false,'Actual candidate owns writer');
 await assertGate();
 // Candidate readiness must never expose business routes or admit mutations.
 for(const [url,method] of [['/','GET'],['/api/products','GET'],['/api/desktop-update/check','POST']]){
  const response=await fetch('http://127.0.0.1:30123'+url,{method,redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,503);
  assert.equal((await response.json()).status,'maintenance');
 }
 trace('candidate ready; injecting '+failure);
 if(failure==='ipc-disconnect')candidate.disconnect();
 else {
  assert.equal(candidate.connected,true);
  assert.equal((await coordinator.query('SELECT pg_advisory_unlock(1642958133,2) AS released')).rows[0].released,true);
 }
 const outcome=await boundedExit(candidate,exit);
 assert.notEqual(outcome.code,0);
 if(failure==='database-gate-loss'){
  assert.equal((await coordinator.query('SELECT pg_try_advisory_lock(1642958133,2) AS acquired')).rows[0].acquired,true);
 }
 assert.equal((await contender.query('SELECT pg_try_advisory_lock(1642958133,2) AS acquired')).rows[0].acquired,false);
 let acquired=false;
 for(let i=0;i<100&&!acquired;i++){
  acquired=(await coordinator.query('SELECT pg_try_advisory_lock(1642958133,1) AS acquired')).rows[0].acquired;
  if(!acquired)await delay(25);
 }
 assert.equal(acquired,true,'Coordinator can reacquire writer after child stops');
 assert.equal((await coordinator.query('SELECT pg_try_advisory_lock(1642958133,3) AS acquired')).rows[0].acquired,true,'Coordinator reacquires transaction fence');
 console.log('Actual compiled POS verified readiness, blocked business requests and stopped after '+failure+'; coordinator recovered writer and fence.');
}finally{
 clearTimeout(deadline);
 if(candidate&&candidate.exitCode===null&&candidate.signalCode===null)candidate.kill();
 try{if(exit)await boundedExit(candidate,exit);}finally{await Promise.allSettled([coordinator.end(),contender.end()]);}
}
}
