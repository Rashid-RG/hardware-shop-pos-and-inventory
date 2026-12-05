// Disposable hosted CI only. Never connect to an operational installation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {realpath,mkdtemp,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {acquireHandoffGate, acquireMaintenanceTransactionFence, captureGateOwner, assertGateOwner, HANDOFF_CLASS, HANDOFF_ID, WRITER_ID, TRANSACTION_FENCE_ID} from '../scripts/database-handoff-gate.mjs';

const windows=process.platform==='win32';
const expected=windows?'postgresql://postgres@127.0.0.1:55432/hardware_pos_ci':'postgresql://postgres:ci-test-only-password@127.0.0.1:5432/hardware_pos_ci';
if(!windows&&process.platform!=='linux')throw Error('Unsupported CI platform.');
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.DATABASE_URL!==expected)throw Error('Disposable hosted repair CI database required.');
const connect=async()=>{
 const c=new pg.Client({connectionString:expected,connectionTimeoutMillis:5000,query_timeout:10000});
 c.on('error',()=>{}); // Terminated coordinator is expected in the interruption case.
 await c.connect();
 return c;
};
const keys=[HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID];
const tryLock=async(c,id,shared=false)=>(await c.query('SELECT pg_try_advisory_lock'+(shared?'_shared':'')+'($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id])).rows[0].acquired;

test('repair coordinator excludes cooperating writers and ordinary table writes until session loss', {timeout:90000}, async()=>{
 const clients=[];
 const open=async()=>{const c=await connect();clients.push(c);return c;};
 const table='ars_repair_ci_'+randomUUID().replaceAll('-','');
 const ident='"'+table+'"';
 let fixtureCreated=false;
 const fixtureHome=await realpath(await mkdtemp(join(tmpdir(),'ars-repair-ci-')));
 const state=windows?join(fixtureHome,'RS Nextward','ARS Distributor'):join(fixtureHome,'.local','share','ars-hardware');
 const control=windows?join(state,'desktop-control'):state;
 const repairName='repair-preparation-'+randomUUID().replaceAll('-','');
 const repair=join(state,repairName);
 const marker=join(control,'repair-interrupted.json');
 const receipt=join(repair,'rollback-preparation.json');
 const root=fileURLToPath(new URL('../',import.meta.url));
 // Use the production Mint marker writer and reviewer inside a child with a
 // private HOME, never the installed user's state. No services are started.
 const python=(code,args=[])=>spawnSync('python3',['-c',code,...args],{
  cwd:root,env:{PATH:process.env.PATH,HOME:fixtureHome,PYTHONPATH:join(root,'scripts','mint')},
  encoding:'utf8',timeout:15000
 });
 const ps=(action,digest='')=>spawnSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(root,'scripts','test-windows-repair-interruption-fixture.ps1'),'-FixtureHome',fixtureHome,'-RepairName',repairName,'-Action',action,'-Digest',digest||'unused'],{
  cwd:root,env:{...process.env,LOCALAPPDATA:fixtureHome},encoding:'utf8',timeout:15000
 });
 const assertStartup=(allowed)=>{
  const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',
   "import {assertOrdinaryStartupAllowed} from './backend/maintenanceStartupGuard.ts'; try {assertOrdinaryStartupAllowed(); process.exit(0)} catch {process.exit(23)}"],{
   cwd:root,env:windows?{...process.env,LOCALAPPDATA:fixtureHome}:{PATH:process.env.PATH,HOME:fixtureHome},encoding:'utf8',timeout:15000
  });
  assert.equal(result.status,allowed?0:23,result.stderr);
 };
 try{
  mkdirSync(repair,{recursive:true,mode:0o700});
  mkdirSync(control,{recursive:true,mode:0o700});
  const raw=JSON.stringify({schema:1,kind:windows?'windows-repair-rollback-preparation':'mint-repair-rollback-preparation',repairSpecificRollbackTested:true,activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false});
  writeFileSync(receipt,raw,{flag:'wx',mode:0o600});
  const receiptDigest=createHash('sha256').update(raw).digest('hex');
  assertStartup(true);
  const coordinator=await open(), rival=await open(), observer=await open();
  const identities=await Promise.all(clients.map(c=>c.query("SELECT current_database() AS db,pg_backend_pid() AS pid,system_identifier::text AS cluster FROM pg_control_system()")));
  assert.ok(identities.every(r=>r.rows[0].db==='hardware_pos_ci'&&r.rows[0].cluster===identities[0].rows[0].cluster));
  assert.equal(new Set(identities.map(r=>r.rows[0].pid)).size,3);
  await observer.query('CREATE TABLE '+ident+' (id integer PRIMARY KEY, quantity integer NOT NULL)');
  fixtureCreated=true;
  await observer.query('INSERT INTO '+ident+' VALUES (1,8)');
  // An already-admitted transaction must prevent maintenance fence acquisition.
  await rival.query('BEGIN');
  await rival.query('SELECT pg_advisory_xact_lock_shared($1::integer,$2::integer)',[HANDOFF_CLASS,TRANSACTION_FENCE_ID]);
  await acquireHandoffGate(coordinator);
  assert.equal(await tryLock(coordinator,WRITER_ID),true);
  await assert.rejects(acquireMaintenanceTransactionFence(coordinator),/Outstanding fenced transaction/);
  await rival.query('ROLLBACK');
  await acquireMaintenanceTransactionFence(coordinator);
  const owner=await captureGateOwner(coordinator);
  await coordinator.query('BEGIN');
  await coordinator.query('LOCK TABLE '+ident+' IN SHARE MODE NOWAIT');
  const begin=windows?ps('begin',receiptDigest):python("import sys; from pathlib import Path; from repair_interruption import STATE,make_record,retain_marker,inspect; assert STATE==Path(sys.argv[1]); retain_marker(STATE,make_record(sys.argv[2],sys.argv[3])); assert inspect(STATE)['markerRetained'] is True",[state,repairName,receiptDigest]);
  assert.equal(begin.status,0,begin.stderr);
  const markerBytes=readFileSync(marker);
  assertStartup(false);
  await rival.query("SET lock_timeout='250ms'");
  // Simulate three stages of a repair plan without switching files or launching an app.
  for(const phase of ['preparation','file-switch-placeholder','verification']){
   for(const id of keys){
    await assertGateOwner(observer,owner,{lockClass:HANDOFF_CLASS,lockId:id});
    assert.equal(await tryLock(rival,id),false,phase+' exclusive lock');
    assert.equal(await tryLock(rival,id,true),false,phase+' shared lock');
   }
   await assert.rejects(rival.query('UPDATE '+ident+' SET quantity=0 WHERE id=1'),{code:'55P03'});
   await assert.rejects(rival.query('INSERT INTO '+ident+' VALUES (2,1)'),{code:'55P03'});
   await assert.rejects(rival.query('DELETE FROM '+ident+' WHERE id=1'),{code:'55P03'});
   assert.deepEqual((await observer.query('SELECT * FROM '+ident)).rows,[{id:1,quantity:8}]);
  }
  // Force loss of the dedicated coordinator backend, rather than claiming a normal close is a crash.
  const terminated=await observer.query('SELECT pg_terminate_backend($1::integer) AS terminated',[owner.pid]);
  assert.equal(terminated.rows[0].terminated,true);
  let released=false;
  for(let i=0;i<50;i++){
   const r=await observer.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1::integer) AS active',[owner.pid]);
   if(!r.rows[0].active){released=true;break;}
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(released,true,'Coordinator backend did not disappear');
  await assert.rejects(assertGateOwner(observer,owner),/ownership not verified/);
  assertStartup(false);
  assert.deepEqual(readFileSync(marker),markerBytes);
  const review=windows?ps('review'):python("import sys; from pathlib import Path; from repair_interruption import STATE,inspect; assert STATE==Path(sys.argv[1]); result=inspect(STATE); assert result['rollbackReceiptMatched'] is True and result['startupAllowed'] is False and result['recoveryAllowed'] is False",[state]);
  assert.equal(review.status,0,review.stderr);
  // A corrupted marker must also fail closed; no recovery action may clear it.
  writeFileSync(marker,'{');
  assertStartup(false);
  const corrupt=windows?ps('review'):python("from repair_interruption import STATE,inspect; inspect(STATE)");
  assert.notEqual(corrupt.status,0);
  assert.equal(readFileSync(marker,'utf8'),'{');
  // Locks cannot survive connection loss. A durable maintenance marker is independently required.
  for(const id of keys)assert.equal(await tryLock(rival,id),true);
  await rival.query('SELECT pg_advisory_unlock_all()');
  assert.deepEqual((await observer.query('SELECT * FROM '+ident)).rows,[{id:1,quantity:8}]);
  await observer.query('UPDATE '+ident+' SET quantity=7 WHERE id=1');
  assert.equal((await observer.query('SELECT quantity FROM '+ident)).rows[0].quantity,7);
 }finally{
  // Close all lock owners before removing only our random CI fixture.
  for(const c of clients)await c.end().catch(()=>{});
  try{
   if(fixtureCreated){
    const cleanup=await connect();
    try{await cleanup.query('DROP TABLE '+ident);}finally{await cleanup.end();}
   }
  }finally{rmSync(fixtureHome,{recursive:true,force:true});}
 }
});

import {withMaintenanceSession} from '../scripts/database-maintenance-session.mjs';
import {withMaintenanceTableFence} from '../scripts/database-maintenance-table-fence.mjs';

test('real maintenance table fence permits reads but excludes writes across stages', {timeout:60000}, async()=>{
 const ident='"ars_fence_ci_'+randomUUID().replaceAll('-','')+'"';
 const fresh=()=>new pg.Client({connectionString:expected,connectionTimeoutMillis:5000,query_timeout:10000});
 let created=false;
 const setup=await connect();
 try{
  await setup.query('CREATE TABLE '+ident+' (id integer PRIMARY KEY, quantity integer NOT NULL)');
  created=true;
  await setup.query('INSERT INTO '+ident+' VALUES (1,8)');
 }finally{await setup.end();}
 try{
  const owner=fresh();
  await withMaintenanceSession(owner,'hardware_pos_ci',session=>withMaintenanceTableFence(owner,session,async fence=>{
   const rival=await connect();
   try{
    await rival.query("SET lock_timeout='250ms'");
    for(const phase of ['backup-placeholder','restore-placeholder','review-placeholder']){
     await fence.assertActive();
     assert.deepEqual((await rival.query('SELECT * FROM '+ident)).rows,[{id:1,quantity:8}]);
     for(const id of keys)assert.equal(await tryLock(rival,id),false,phase);
     for(const sql of ['UPDATE '+ident+' SET quantity=0 WHERE id=1','INSERT INTO '+ident+' VALUES (2,1)','DELETE FROM '+ident+' WHERE id=1']){
      await assert.rejects(rival.query(sql),{code:'55P03'});
     }
    }
   }finally{await rival.end();}
  }));
  const check=await connect();
  try{
   for(const id of keys)assert.equal(await tryLock(check,id),true);
   await check.query('SELECT pg_advisory_unlock_all()');
   assert.deepEqual((await check.query('SELECT * FROM '+ident)).rows,[{id:1,quantity:8}]);
   await check.query('UPDATE '+ident+' SET quantity=7 WHERE id=1');
   assert.equal((await check.query('SELECT quantity FROM '+ident)).rows[0].quantity,7);
  }finally{await check.end();}
  // A separate connected client at scope entry must prevent work.
  const busy=await connect();
  try{
   const next=fresh();
   await assert.rejects(withMaintenanceSession(next,'hardware_pos_ci',session=>withMaintenanceTableFence(next,session,async()=>assert.fail('Busy database admitted'))),/Other database clients/);
  }finally{await busy.end();}
 }finally{
  if(created){const cleanup=await connect();try{await cleanup.query('DROP TABLE '+ident);}finally{await cleanup.end();}}
 }
});

test('maintenance fence cannot report success after the dedicated writer session is terminated', {timeout:60000}, async()=>{
 const ident='"ars_fence_loss_ci_'+randomUUID().replaceAll('-','')+'"';
 const setup=await connect();
 let created=false;
 try{
  await setup.query('CREATE TABLE '+ident+' (id integer PRIMARY KEY)');
  created=true;
 }finally{await setup.end();}
 let reachedProtectedStage=false,completed=false;
 try{
  const owner=new pg.Client({connectionString:expected,connectionTimeoutMillis:5000,query_timeout:10000});
  await assert.rejects(withMaintenanceSession(owner,'hardware_pos_ci',session=>withMaintenanceTableFence(owner,session,async fence=>{
   await fence.assertActive();
   const observer=await connect();
   try{
    const result=await observer.query('SELECT pg_terminate_backend($1::integer) AS terminated',[fence.owner.pid]);
    assert.equal(result.rows[0].terminated,true);
    for(let i=0;i<50&&!fence.signal.aborted;i++)await new Promise(resolve=>setTimeout(resolve,100));
    await assert.rejects(fence.assertActive());
    assert.equal(fence.signal.aborted,true);
    // Mark success only after all termination and loss assertions pass.
    // Even if a stage returns, the outer fence must reject completion.
    reachedProtectedStage=true;
    return true;
   }finally{await observer.end();}
  })).then(()=>{completed=true;}));
  assert.equal(reachedProtectedStage,true);
  assert.equal(completed,false);
 }finally{
  if(created){const cleanup=await connect();try{await cleanup.query('DROP TABLE '+ident);}finally{await cleanup.end();}}
 }
});

import {reviewRepairUnderProtection} from '../scripts/protected-repair-review.mjs';
import {retainProtectedRepairInterruption} from '../scripts/protected-repair-interruption.mjs';
test('protected repair coordinator verifies stable evidence without granting activation', {timeout:90000}, async()=>{
 const ident='"ars_repair_review_ci_'+randomUUID().replaceAll('-','')+'"';
 const setup=await connect();
 try{await setup.query('CREATE TABLE '+ident+' (id integer PRIMARY KEY)');}finally{await setup.end();}
 const fresh=()=>new pg.Client({connectionString:expected,connectionTimeoutMillis:5000,query_timeout:10000});
 // Wait for the preceding disposable connection to disappear server-side.
 // The admin observer connects to a different database, so it cannot
 // interfere with the production fence's other-client exclusion check.
 const review=async options=>{
  const adminUrl=new URL(expected);
  adminUrl.pathname='/postgres';
  const admin=new pg.Client({connectionString:adminUrl.href,connectionTimeoutMillis:5000,query_timeout:10000});
  try{
   await admin.connect();
   let quiet=false;
   for(let attempt=0;attempt<100;attempt++){
    const r=await admin.query("SELECT NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname='hardware_pos_ci' AND backend_type='client backend') AND NOT EXISTS (SELECT 1 FROM pg_prepared_xacts WHERE database='hardware_pos_ci') AS quiet");
    if(r.rows[0]?.quiet===true){quiet=true;break;}
    await new Promise(resolve=>setTimeout(resolve,50));
   }
   assert.equal(quiet,true,'Previous disposable fixture sessions must have exited before protected review');
  }finally{await admin.end();}
  return reviewRepairUnderProtection(fresh(),'hardware_pos_ci',options);
 };
 const plan={schema:1,kind:'windows-repair-activation-plan',observationOnly:true,
  repairFolder:'repair-preparation-'+randomUUID().replaceAll('-',''),rollbackReceiptDigest:'a'.repeat(64),
  activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false,fileSwitchAllowed:false,
  continuousExclusionVerified:false,nativeHostRepairCertified:false};
 try{
  let reads=0;
  const result=await review({
   readPlan:async()=>{reads++;return {...plan};},
   verifyEvidence:async(record,fence)=>{
    assert.equal(record.repairFolder,plan.repairFolder);
    await fence.assertActive();
    const rival=await connect();
    try{
     await rival.query("SET lock_timeout='250ms'");
     await assert.rejects(rival.query('INSERT INTO '+ident+' VALUES (1)'),{code:'55P03'});
     for(const id of keys)assert.equal(await tryLock(rival,id),false);
    }finally{await rival.end();}
    return true;
   }
  });
  assert.equal(reads,2);
  assert.equal(result.evidenceMatched,true);
  for(const flag of ['activationAllowed','startupAllowed','repairApplied','rollbackAllowed','fileSwitchAllowed','continuousExclusionVerified'])assert.equal(result[flag],false);
  let changed=0;
  await assert.rejects(review({
   readPlan:async()=>({...plan,rollbackReceiptDigest:(changed++?'b':'a').repeat(64)}),
   verifyEvidence:async()=>true
  }),/Repair plan changed/);
  await assert.rejects(review({
   readPlan:async()=>({...plan,activationAllowed:true}),
   verifyEvidence:async()=>assert.fail('Authorizing plan admitted')
  }),/Non-authorizing repair plan required/);
  await assert.rejects(review({
   readPlan:async()=>({...plan}),verifyEvidence:async()=>false
  }),/Repair evidence verification failed/);
  let reached=false;
  // Use the same native asynchronous canonical path resolver as the
  // production marker writer (realpathSync may retain Windows 8.3 aliases).
  const state=await realpath(await mkdtemp(join(tmpdir(),'ars-protected-repair-ci-')));
  try{
   const control=join(state,'desktop-control'),folder=join(state,plan.repairFolder);
   mkdirSync(control,{mode:0o700});
   mkdirSync(folder,{mode:0o700});
   const raw=JSON.stringify({schema:1,kind:'windows-repair-rollback-preparation',repairSpecificRollbackTested:true,
    activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false});
   writeFileSync(join(folder,'rollback-preparation.json'),raw,{flag:'wx',mode:0o600});
   const retainedPlan={...plan,rollbackReceiptDigest:createHash('sha256').update(raw).digest('hex')};
   const marker=join(control,'repair-interrupted.json');
   // Verify the fixture itself satisfies the unchanged production path guard.
   for(const p of [state,control,folder,join(folder,'rollback-preparation.json')]){
    const observed=await realpath(p),stat=await lstat(p);
    assert.equal(stat.isSymbolicLink(),false,'Fixture must not be linked: '+p);
    assert.equal(windows?observed.toLowerCase():observed,windows?p.toLowerCase():p,'Fixture canonical path mismatch: '+p);
   }
   await assert.rejects(review({
    readPlan:async()=>({...retainedPlan}),
    verifyEvidence:async(record,fence)=>{
     // The native mutex contract is exercised separately by the Windows
     // fixture. Here the protection scope is the actual PostgreSQL session.
     const result=await retainProtectedRepairInterruption(state,record,fence,async()=>true);
     assert.equal(result.markerRetained,true);
     const bytes=readFileSync(marker);
     const observer=await connect();
     try{
      assert.equal((await observer.query('SELECT pg_terminate_backend($1::integer) AS terminated',[fence.owner.pid])).rows[0].terminated,true);
      for(let i=0;i<50&&!fence.signal.aborted;i++)await new Promise(resolve=>setTimeout(resolve,100));
      assert.equal(fence.signal.aborted,true);
      await assert.rejects(fence.assertActive());
      assert.deepEqual(readFileSync(marker),bytes);
      reached=true;
      return true;
     }finally{await observer.end();}
    }
   }),error=>{
      if(!reached)throw Error('Repair interruption fixture failed before confirmed database loss: '+error.message,{cause:error});
      return true;
     });
     assert.equal(reached,true);
   assert.equal(JSON.parse(readFileSync(marker,'utf8')).startupAllowed,false);
  }finally{rmSync(state,{recursive:true,force:true});}
 }finally{const cleanup=await connect();try{await cleanup.query('DROP TABLE '+ident);}finally{await cleanup.end();}}
});

import {withExclusiveDesktopReview} from '../scripts/desktop-exclusive-review.mjs';

test('real desktop recovery review detects a late client despite cached PostgreSQL statistics', {timeout:90000}, async()=>{
 const ident='"ars_desktop_exclusion_ci_'+randomUUID().replaceAll('-','')+'"';
 const fresh=()=>new pg.Client({connectionString:expected,connectionTimeoutMillis:5000,query_timeout:10000});
 let created=false;
 const setup=await connect();
 try{
  await setup.query('CREATE TABLE '+ident+' (id integer PRIMARY KEY, quantity integer NOT NULL)');
  created=true;
  await setup.query('INSERT INTO '+ident+' VALUES (1,8)');
 }finally{await setup.end();}
 try{
  // Wait for prior fixture connections to leave, using a bounded independent
  // observation. Never terminate a client to make the strict test pass.
  const waitQuiet=async()=>{
   const probe=await connect();
   try{
    for(let i=0;i<50;i++){
     const q=await probe.query("SELECT NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') AS quiet");
     if(q.rows[0]?.quiet===true)return;
     await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('Disposable database did not become quiet.');
   }finally{await probe.end();}
  };
  await waitQuiet();
  const first=fresh();
  await withMaintenanceSession(first,'hardware_pos_ci',scope=>withMaintenanceTableFence(first,scope,fence=>withExclusiveDesktopReview(first,fence,async strict=>{
   await strict.assertActive();
   assert.deepEqual((await first.query('SELECT * FROM '+ident)).rows,[{id:1,quantity:8}]);
  })));
  await waitQuiet();
  const owner=fresh();
  let entered=false,lateConnected=false,rejectedAtBoundary=false;
  await assert.rejects(withMaintenanceSession(owner,'hardware_pos_ci',scope=>withMaintenanceTableFence(owner,scope,fence=>withExclusiveDesktopReview(owner,fence,async strict=>{
   entered=true;
   // Explicitly use transaction-scoped statistics caching. The strict
   // observer must refresh rather than trust the first activity snapshot.
   await owner.query("SET LOCAL stats_fetch_consistency='snapshot'");
   await strict.assertActive();
   const late=await connect();
   try{
    lateConnected=true;
    await late.query('SELECT 1');
    await late.query("SET lock_timeout='250ms'");
    await assert.rejects(late.query('UPDATE '+ident+' SET quantity=0 WHERE id=1'),{code:'55P03'});
    await assert.rejects(strict.assertActive(),/Database session exclusion not verified/);
    rejectedAtBoundary=true;
    // Leave this scope without reporting success, closing only our client.
    throw Error('Late client blocked protected review');
   }finally{await late.end();}
  }))),/Late client blocked protected review/);
  assert.equal(entered&&lateConnected&&rejectedAtBoundary,true);
  await waitQuiet();
  const terminal=fresh();
  let terminalRival,bodyReturned=false;
  try{
   await assert.rejects(withMaintenanceSession(terminal,'hardware_pos_ci',scope=>withMaintenanceTableFence(terminal,scope,fence=>withExclusiveDesktopReview(terminal,fence,async()=>{
    terminalRival=await connect();
    await terminalRival.query('SELECT 1');
    bodyReturned=true;
    return true;
   }))),/Database session exclusion not verified/);
   assert.equal(bodyReturned,true,'Review body must complete before final rejection');
  }finally{if(terminalRival)await terminalRival.end();}
  const verify=await connect();
  try{
   assert.deepEqual((await verify.query('SELECT * FROM '+ident)).rows,[{id:1,quantity:8}]);
   for(const id of keys)assert.equal(await tryLock(verify,id),true);
   await verify.query('SELECT pg_advisory_unlock_all()');
  }finally{await verify.end();}
 }finally{
  if(created){const cleanup=await connect();try{await cleanup.query('DROP TABLE '+ident);}finally{await cleanup.end();}}
 }
});

import {observeRecoveryWriter,sameRecoveryWriter} from '../scripts/recovery-writer-identity.mjs';
test('protected readiness writer is independently identified and replacement is refused', {timeout:60000}, async()=>{
 const writer=await connect(),observer=await connect(),replacement=await connect();
 try{
  assert.equal(await tryLock(writer,WRITER_ID),true);
  const proof=await observeRecoveryWriter(writer,{ownSession:true});
  assert.deepEqual(await observeRecoveryWriter(observer,{expected:proof}),proof);
  await assert.rejects(observeRecoveryWriter(observer,{ownSession:true}),/not verified/);
  await observer.query('BEGIN');
  await observer.query("SET LOCAL stats_fetch_consistency='snapshot'");
  assert.deepEqual(await observeRecoveryWriter(observer,{expected:proof}),proof);
  await writer.query('SELECT pg_advisory_unlock_all()');
  await assert.rejects(observeRecoveryWriter(observer,{expected:proof}),/not verified/);
  assert.equal(await tryLock(replacement,WRITER_ID),true);
  const next=await observeRecoveryWriter(replacement,{ownSession:true});
  assert.equal(sameRecoveryWriter(proof,next),false);
  await assert.rejects(observeRecoveryWriter(observer,{expected:proof}),/not verified/);
  assert.deepEqual(await observeRecoveryWriter(observer,{expected:next}),next);
  await observer.query('ROLLBACK');
 }finally{await Promise.all([writer.end(),observer.end(),replacement.end()]);}
});
