// Real compiled POS startup on the private native Windows CI cluster.
import assert from 'node:assert/strict';
import pg from 'pg';
import {withInstalledUpdateProtection} from './installed-update-protection.mjs';
import {bindInstalledStartup} from './installed-startup-transport.mjs';
import {spawn,fork,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,resolve} from 'node:path';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {readFile,mkdir,writeFile,rm,cp,readdir} from 'node:fs/promises';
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
const existingFailureScenarios=['ipc-disconnect','database-gate-loss','candidate-readiness-mismatch'];
for(const failure of [...existingFailureScenarios,'candidate-success']){
trace('protected handoff test started: '+failure);
const coordinator=new pg.Client({connectionString,query_timeout:5000});
const contender=new pg.Client({connectionString,query_timeout:5000});
let candidate,exit,deadline,transactionRoot,candidateFile,releaseRoot,runtimeRoot;
try{
 await coordinator.connect();await contender.connect();
 for(const id of [2,1,3]){
  assert.equal((await coordinator.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired,true);
 }
 const owner=(await coordinator.query('SELECT pg_backend_pid() AS pid,backend_start::text AS started FROM pg_stat_activity WHERE pid=pg_backend_pid()')).rows[0];
 const version=JSON.parse(await readFile('package.json','utf8')).version;
 const previousFile=resolve('dist/server.cjs');
 const previousBytes=await readFile(previousFile);
 const old=createHash('sha256').update(previousBytes).digest('hex');
 const rollback=failure==='candidate-readiness-mismatch';
 const success=failure==='candidate-success';
 const switching=rollback||success;
 let candidateDigest=old;
 let receiptRaw;
 if(switching){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
  assert.ok(process.env.RUNNER_TEMP);
  const id=randomUUID().replaceAll('-','');
  releaseRoot=join(process.cwd(),'native-release-'+id);
  await mkdir(releaseRoot);
  await cp(resolve('dist'),join(releaseRoot,'dist'),{recursive:true,errorOnExist:true,force:false});
  await cp(resolve('package.json'),join(releaseRoot,'package.json'),{errorOnExist:true,force:false});
  candidateFile=join(releaseRoot,'dist','server.cjs');
  runtimeRoot=join(process.env.RUNNER_TEMP,'ars-runtime-'+id);
  await mkdir(runtimeRoot);
  await mkdir(join(runtimeRoot,'uploads','products'),{recursive:true});
  await mkdir(join(runtimeRoot,'uploads','shops'));
  await mkdir(join(runtimeRoot,'backups'));
  await writeFile(join(runtimeRoot,'.env.local'),'DATABASE_URL='+connectionString+'\nJWT_SECRET='+process.env.JWT_SECRET+'\n',{flag:'wx'});
  await writeFile(join(runtimeRoot,'uploads','products','native-preserved.txt'),'historical upload',{flag:'wx'});
  await writeFile(join(runtimeRoot,'backups','native-preserved.txt'),'historical backup',{flag:'wx'});
  // Two executable identities of the same compiled release, not a claim of
  // cross-version schema compatibility. Only this disposable candidate differs.
  const bytes=Buffer.concat([previousBytes,Buffer.from('\n// disposable rollback candidate '+id+'\n')]);
  await writeFile(candidateFile,bytes);
  candidateDigest=createHash('sha256').update(bytes).digest('hex');
  assert.notEqual(candidateDigest,old);
  transactionRoot=join(process.env.RUNNER_TEMP,'ars-handoff-native-'+id);
  await mkdir(transactionRoot);
  receiptRaw=JSON.stringify({schema:1,kind:'windows-protected-release-selection',switchId:id,selection:{previousBuildDigest:old,candidateDigest,selectionVerified:true},activationAllowed:false,startupAllowed:false,rollbackAllowed:false,continuousExclusionVerified:false});
  const selectionDigest=createHash('sha256').update(receiptRaw).digest('hex').toUpperCase();
  await writeFile(join(transactionRoot,'release-selection.json'),receiptRaw,{flag:'wx'});
  await writeFile(join(transactionRoot,'runtime-active.json'),JSON.stringify({schema:1,switchId:id,digest:old,selectionDigest,activationAllowed:false}),{flag:'wx'});
  await writeFile(join(transactionRoot,'runtime-switch-journal.json'),JSON.stringify({schema:1,switchId:id,previousDigest:old,candidateDigest,phase:'prepared',sequence:1,previousJournalDigest:'',selectionDigest,activationAllowed:false}),{flag:'wx'});
 }
 const runtimeInventory=async()=>{
  if(!switching)return null;
  const members=['.env.local','uploads/products/native-preserved.txt','backups/native-preserved.txt'];
  return Promise.all(members.map(async member=>createHash('sha256').update(await readFile(join(runtimeRoot,member))).digest('hex')));
 };
 const beforeRuntime=await runtimeInventory();
 const assertCoordinatorProtection=async(stage)=>{
  const owned=await coordinator.query("SELECT count(DISTINCT objid)::int AS locks FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=1642958133 AND objid IN (1,2,3) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()");
  assert.equal(owned.rows[0].locks,3,'Coordinator must own all three leases');
  for(const id of [1,2,3]){
   const r=await contender.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id]);
   assert.equal(r.rows[0].acquired,false,'Coordinator protection required before '+stage);
  }
 };
 const nativeStage=async(stage,expectedPhase,expectedDigest,expectedBoundary='none')=>{
  await assertCoordinatorProtection(stage);
  trace('native pointer stage started: '+stage);
  const psHome=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0');
  const abort=new AbortController();
  let checking=false,protectionError;
  const watchdog=setInterval(async()=>{
   if(checking||abort.signal.aborted)return;
   checking=true;
   try{
    const r=await coordinator.query("SELECT count(DISTINCT objid)::int AS locks FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=1642958133 AND objid IN (1,2,3) AND objsubid=2 AND mode='ExclusiveLock' AND granted AND pid=pg_backend_pid()");
    assert.equal(r.rows[0].locks,3);
   }catch(e){protectionError=e;abort.abort();}
   finally{checking=false;}
  },500);
  let stdout;
  try{
   const result=await promisify(execFile)(join(psHome,'powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(process.cwd(),'rehearse-windows-handoff-pointer.ps1'),'-Control',transactionRoot,'-Stage',stage],{windowsHide:true,timeout:60000,maxBuffer:65536,signal:abort.signal,env:{...process.env,PSModulePath:join(psHome,'Modules')}});
   stdout=result.stdout;
  }catch(e){throw Error('Native pointer stage '+stage+' failed: '+(e.stderr||e.message),{cause:protectionError||e});}
  finally{clearInterval(watchdog);}
  if(protectionError)throw protectionError;
  await assertCoordinatorProtection(stage);
  trace('native pointer stage completed: '+stage);
  const value=JSON.parse(stdout);
  assert.deepEqual([value.phase,value.selectedDigest,value.boundary],[expectedPhase,expectedDigest,expectedBoundary]);
  assert.equal(value.activationAllowed,false);
  assert.equal(value.startupAllowed,false);
  assert.equal(JSON.parse(await readFile(join(transactionRoot,'runtime-active.json'),'utf8')).digest,expectedDigest);
 };
 for(const purpose of rollback?['candidate','rollback']:['candidate']){
 const executable=switching&&purpose==='candidate'?candidateFile:previousFile;
 const digest=createHash('sha256').update(await readFile(executable)).digest('hex');
 if(switching){
  if(purpose==='candidate'){
   // Simulate termination after replacing the pointer but before advancing
   // the journal; a separate native invocation must recover that boundary.
   await nativeStage('candidate-pointer-only','prepared',candidateDigest,'forward-pointer-replaced');
   await nativeStage('candidate-selected','switched',candidateDigest);
  }else await nativeStage('rollback-selected','rollback-required',old,'rollback-pointer-replaced');
 }
 assert.equal(digest,purpose==='candidate'?candidateDigest:old);
 const token=randomBytes(32).toString('hex');
 candidate=fork(executable,[],{cwd:switching&&purpose==='candidate'?releaseRoot:process.cwd(),execArgv:[],env:{...process.env,...(switching?{ARS_RUNTIME_ROOT:runtimeRoot}:{}),ARS_CI_PROTECTED_STARTUP:'1'},stdio:['ignore','ignore','pipe','ipc'],windowsHide:true});
 let childSession;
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
    if(phase==='writer-acquired'){
     phase='confirming';
     assert.deepEqual(m,{schema:1,type:'writer-acquired',token,session:childSession});
     await assertGate();
     const both=(await coordinator.query("SELECT count(DISTINCT l.objid)=2 AS owned FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=1642958133 AND l.objid IN (1,3) AND l.objsubid=2 AND l.mode='ExclusiveLock' AND l.granted AND l.pid=$1::integer AND a.backend_start=$2::timestamptz AND a.datname=current_database()",[childSession.pid,childSession.started])).rows[0];
     assert.equal(both.owned,true,'Authenticated child must retain writer and exclusive transaction fence until acknowledgement');
     await assertGate();
     phase='confirmed';
     candidate.send({schema:1,type:'writer-confirmed',token},error=>error?reject(error):resolve());
     return;
    }
    assert.equal(phase,'proof');phase='transferring';
    const {session,...proof}=m;
    assert.deepEqual(proof,{schema:1,type:'proof',token,pid:candidate.pid,version,digest});
    assert.ok(Number.isSafeInteger(session?.pid)&&session.pid>0&&session.pid!==owner.pid);
    const observed=(await coordinator.query("SELECT pid,backend_start::text AS started,datname AS database,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\" FROM pg_stat_activity WHERE pid=$1 AND datname=current_database()",[session.pid])).rows;
    assert.equal(observed.length,1);
    assert.deepEqual(session,observed[0]);
    childSession=Object.freeze({...session});
    await assertCoordinatorProtection('authenticated child database session');
    trace('private proof verified');
    await assertGate();
    for(const id of [3,1])assert.equal((await coordinator.query('SELECT pg_advisory_unlock(1642958133,$1::integer) AS released',[id])).rows[0].released,true);
    await assertGate();
    phase='writer-acquired';
    candidate.send({schema:1,type:'accepted',token,owner},error=>{if(error)reject(error);});
   }catch(error){reject(error);}
  });
 });
 clearTimeout(deadline);
 trace('writer transfer accepted');
 if(rollback&&purpose==='candidate'){
  const wrong=version==='9.9.9'?'9.9.8':'9.9.9';
  await assert.rejects(waitForInstalledRelease(wrong,candidate.pid,{port:30123,timeoutMs:90000,assertActive:assertGate}),/Readiness does not match the expected POS process and release/);
  trace('candidate rejected by version check');
 }else await waitForInstalledRelease(version,candidate.pid,{port:30123,timeoutMs:90000,assertActive:assertGate});
 assert.equal((await contender.query('SELECT pg_try_advisory_lock(1642958133,1) AS acquired')).rows[0].acquired,false,'Actual candidate owns writer');
 const boundWriter=(await coordinator.query("SELECT EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=1642958133 AND l.objid=1 AND l.objsubid=2 AND l.mode='ExclusiveLock' AND l.granted AND l.pid=$1::integer AND a.backend_start=$2::timestamptz AND a.datname=current_database()) AS owned",[childSession.pid,childSession.started])).rows[0];
 assert.equal(boundWriter.owned,true,'Ready writer must be the authenticated child session');
 await assertGate();
 // Candidate readiness must never expose business routes or admit mutations.
 for(const [url,method] of [['/','GET'],['/api/products','GET'],['/api/desktop-update/check','POST']]){
  const response=await fetch('http://127.0.0.1:30123'+url,{method,redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,503);
  assert.equal((await response.json()).status,'maintenance');
 }
 trace('candidate ready; injecting '+failure);
 if(failure!=='database-gate-loss')candidate.disconnect();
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
 if(switching){
  assert.deepEqual(await runtimeInventory(),beforeRuntime,'External configuration, uploads and backup must survive release startup');
  assert.deepEqual(await readdir(join(runtimeRoot,'backups')),['native-preserved.txt']);
  if(!success)await nativeStage(purpose+'-returned',purpose==='candidate'?'rollback-required':'rolled-back',digest);
 }
 console.log('Actual compiled POS verified readiness, blocked business requests and stopped after '+failure+' ('+purpose+'); coordinator recovered writer and fence.');
 }
 if(success){
  // The readiness-only candidate has exited. Both transition and writer
  // protection are held by the coordinator. Start the selected candidate
  // in its own directory only after the ordinary startup gate is available.
  // This fixture never changes a real installation's maintenance evidence.
  await assertCoordinatorProtection('before selected candidate operational startup');
  for(const id of [3,1,2])assert.equal((await coordinator.query('SELECT pg_advisory_unlock(1642958133,$1::integer) AS released',[id])).rows[0].released,true);
  candidate=spawn(process.execPath,[candidateFile],{cwd:releaseRoot,env:{...process.env,ARS_RUNTIME_ROOT:runtimeRoot},stdio:['ignore','ignore','pipe'],windowsHide:true});
  let candidateError='';
  candidate.stderr.on('data',b=>{candidateError=(candidateError+b.toString()).slice(-8000);});
  candidate.on('error',()=>{});
  exit=observeExit(candidate);exit.catch(()=>{});
  await waitForInstalledRelease(version,candidate.pid,{port:30123,timeoutMs:90000,assertActive:async()=>{
   assert.equal(candidate.exitCode,null,candidateError);assert.equal(candidate.signalCode,null,candidateError);
  }});
  const asset=await fetch('http://127.0.0.1:30123/uploads/products/native-preserved.txt',{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(asset.status,200);assert.equal(await asset.text(),'historical upload');
  assert.deepEqual(await runtimeInventory(),beforeRuntime);
  assert.equal((await contender.query('SELECT pg_try_advisory_lock(1642958133,1) AS acquired')).rows[0].acquired,false,'Operational candidate retains writer lease');
  // Commit the successful fixture journal only after ordinary readiness and
  // historical data access have passed. Reacquire every lease first.
  candidate.kill();
  await boundedExit(candidate,exit);
  for(const id of [2,1,3]){
   let acquired=false;
   for(let i=0;i<100&&!acquired;i++){
    acquired=(await coordinator.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired;
    if(!acquired)await delay(25);
   }
   assert.equal(acquired,true,'Coordinator reacquires protection after operational candidate verification');
  }
  await nativeStage('candidate-completed','completed',candidateDigest);
  const completed=JSON.parse(await readFile(join(transactionRoot,'runtime-switch-journal.json'),'utf8'));
  assert.equal(completed.phase,'completed');assert.equal(completed.sequence,3);
  assert.equal(JSON.parse(await readFile(join(transactionRoot,'runtime-active.json'),'utf8')).digest,candidateDigest);
  assert.equal(JSON.parse(await readFile(join(transactionRoot,'runtime-previous.json'),'utf8')).digest,old);
  assert.equal(await readFile(join(transactionRoot,'release-selection.json'),'utf8'),receiptRaw);
  assert.deepEqual(await runtimeInventory(),beforeRuntime);
  assert.equal(createHash('sha256').update(await readFile(previousFile)).digest('hex'),old);
  trace('Selected candidate reached ordinary operational readiness; durable completed journal and historical data verified.');
  // Simulate a fresh boot after the coordinator has durably completed the
  // transaction. Resolve the executable from the persisted selection rather
  // than assuming the in-memory candidate is still the selected release.
  const durableJournal=await readFile(join(transactionRoot,'runtime-switch-journal.json'));
  const durablePointer=await readFile(join(transactionRoot,'runtime-active.json'));
  const selected=JSON.parse(durablePointer);
  const journal=JSON.parse(durableJournal);
  assert.equal(journal.phase,'completed');
  assert.equal(selected.switchId,journal.switchId);
  assert.equal(selected.selectionDigest,journal.selectionDigest);
  assert.equal(selected.digest,journal.candidateDigest);
  const retainedReleases=new Map([[old,previousFile],[candidateDigest,candidateFile]]);
  const restartFile=retainedReleases.get(selected.digest);
  assert.ok(restartFile,'Durable selection identifies a retained release');
  assert.equal(createHash('sha256').update(await readFile(restartFile)).digest('hex'),selected.digest);
  await assertCoordinatorProtection('before post-completion restart');
  for(const id of [3,1,2])assert.equal((await coordinator.query('SELECT pg_advisory_unlock(1642958133,$1::integer) AS released',[id])).rows[0].released,true);
  candidate=spawn(process.execPath,[restartFile],{cwd:releaseRoot,env:{...process.env,ARS_RUNTIME_ROOT:runtimeRoot},stdio:['ignore','ignore','pipe'],windowsHide:true});
  let restartError='';
  candidate.stderr.on('data',b=>{restartError=(restartError+b.toString()).slice(-8000);});
  candidate.on('error',()=>{});
  exit=observeExit(candidate);exit.catch(()=>{});
  await waitForInstalledRelease(version,candidate.pid,{port:30123,timeoutMs:90000,assertActive:async()=>{
   assert.equal(candidate.exitCode,null,restartError);assert.equal(candidate.signalCode,null,restartError);
  }});
  assert.equal((await contender.query('SELECT pg_try_advisory_lock(1642958133,1) AS acquired')).rows[0].acquired,false,'Restarted candidate retains writer lease');
  const restartedAsset=await fetch('http://127.0.0.1:30123/uploads/products/native-preserved.txt',{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(restartedAsset.status,200);assert.equal(await restartedAsset.text(),'historical upload');
  assert.deepEqual(await runtimeInventory(),beforeRuntime);
  assert.deepEqual(await readFile(join(transactionRoot,'runtime-switch-journal.json')),durableJournal);
  assert.deepEqual(await readFile(join(transactionRoot,'runtime-active.json')),durablePointer);
  assert.equal(await readFile(join(transactionRoot,'release-selection.json'),'utf8'),receiptRaw);
  candidate.kill();
  await boundedExit(candidate,exit);
  trace('Post-completion restart resolved the durable selection, retained the writer lease and preserved historical runtime evidence.');
 }
 if(rollback){
  const final=JSON.parse(await readFile(join(transactionRoot,'runtime-switch-journal.json'),'utf8'));
  assert.equal(final.phase,'rolled-back');assert.equal(final.sequence,4);
  assert.equal(JSON.parse(await readFile(join(transactionRoot,'runtime-active.json'),'utf8')).digest,old);
  assert.equal(JSON.parse(await readFile(join(transactionRoot,'runtime-failed-candidate.json'),'utf8')).digest,candidateDigest);
  assert.equal(await readFile(join(transactionRoot,'release-selection.json'),'utf8'),receiptRaw);
  assert.equal(createHash('sha256').update(await readFile(previousFile)).digest('hex'),old);
  trace('native transaction rollback verified with retained executable and continuous coordinator gate');
  // The previous release must be able to use the same external storage through
  // ordinary startup, not only a protected readiness-only child. This is a
  // disposable CI transition; it does not clear any installed maintenance hold.
  await assertCoordinatorProtection('before ordinary recovered startup');
  for(const id of [3,1,2])assert.equal((await coordinator.query('SELECT pg_advisory_unlock(1642958133,$1::integer) AS released',[id])).rows[0].released,true);
  candidate=spawn(process.execPath,[previousFile],{cwd:process.cwd(),env:{...process.env,ARS_RUNTIME_ROOT:runtimeRoot},stdio:['ignore','ignore','pipe'],windowsHide:true});
  let recoveryError='';
  candidate.stderr.on('data',b=>{recoveryError=(recoveryError+b.toString()).slice(-8000);});
  candidate.on('error',()=>{});
  exit=observeExit(candidate);exit.catch(()=>{});
  await waitForInstalledRelease(version,candidate.pid,{port:30123,timeoutMs:90000,assertActive:async()=>{assert.equal(candidate.exitCode,null,recoveryError);assert.equal(candidate.signalCode,null,recoveryError);}});
  const asset=await fetch('http://127.0.0.1:30123/uploads/products/native-preserved.txt',{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(asset.status,200);
  assert.equal(await asset.text(),'historical upload');
  assert.deepEqual(await runtimeInventory(),beforeRuntime);
  candidate.kill();
  await boundedExit(candidate,exit);
  trace('Ordinary recovered POS served historical upload from shared external runtime.');
 }
}finally{
 clearTimeout(deadline);
 if(candidate&&candidate.exitCode===null&&candidate.signalCode===null)candidate.kill();
 try{if(exit)await boundedExit(candidate,exit);}finally{
  await Promise.allSettled([coordinator.end(),contender.end()]);
  if(releaseRoot)await rm(releaseRoot,{recursive:true,force:true});
  if(runtimeRoot)await rm(runtimeRoot,{recursive:true,force:true});
  if(transactionRoot)await rm(transactionRoot,{recursive:true,force:true});
 }
}
}

// Exercise the installed coordinator's private transport against the real server.
const database = new pg.Client({connectionString, query_timeout:5000});
const transition = new pg.Client({connectionString, query_timeout:5000});
const hold = join(process.env.RUNNER_TEMP, 'startup-hold-' + randomUUID());
const holdContents = randomUUID();
let application, stopped, transport;
try {
 await writeFile(hold, holdContents, {flag:'wx'});
 await database.connect();
 const {rows:[binding]} = await database.query('SELECT current_database() AS database, system_identifier::text AS "systemIdentifier", (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()');
 const version = JSON.parse(await readFile('package.json','utf8')).version;
 const executable = resolve('dist/server.cjs');
 const digest = createHash('sha256').update(await readFile(executable)).digest('hex');
 await withInstalledUpdateProtection(transition, binding, {
  assertMaintenanceHold:async () => (await readFile(hold,'utf8')) === holdContents,
  authenticateChild:binding => transport.authenticate(binding),
  verifyChildStopped:async child => child.processPid === application.pid && application.exitCode !== null,
  async work(scope) {
   application = fork(executable, [], {execArgv:[], env:{...process.env,ARS_CI_PROTECTED_STARTUP:'1'}, stdio:['ignore','ignore','inherit','ipc'], windowsHide:true});
   stopped = observeExit(application);
   stopped.catch(()=>{});
   transport = bindInstalledStartup(application, {version,digest,observer:database,signal:scope.signal});
   const receipt = await transport.transfer(scope);
   await waitForInstalledRelease(version,receipt.pid,{port:30123, timeoutMs:90000, assertActive:scope.assertActive, signal:scope.signal});
   assert.equal((await fetch('http://127.0.0.1:30123/api/products',{signal:AbortSignal.timeout(5000)})).status,503);
   application.disconnect();
   await boundedExit(application,stopped);
   await scope.reclaimAfterStop();
  }
 });
 trace('Installed protection verified the compiled POS process, private writer transfer, readiness and return of both leases.');
} finally {
 transport?.close();
 if(application && application.exitCode === null && application.signalCode === null) application.kill();
 if(stopped) await boundedExit(application,stopped);
 await database.end();
 await rm(hold,{force:true});
}
