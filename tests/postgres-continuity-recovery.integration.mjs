// Disposable hosted CI only. Never point this at an installed shop.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import pg from 'pg';
import {establishWriterContinuity} from '../scripts/writer-continuity-guard.mjs';
import {observeContinuityProtectedCandidate} from '../scripts/continuity-protected-candidate.mjs';
import {HANDOFF_CLASS,HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID} from '../scripts/database-handoff-gate.mjs';
import {reconstructProtectedState} from '../backend/normalizedState.ts';
const url='postgresql://postgres:ci-continuity-only@127.0.0.1:55433/hardware_pos_ars';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.DATABASE_URL!==url||process.platform!=='linux')throw Error('Disposable hosted continuity CI required.');
const fresh=(connectionString=url)=>{
 const c=new pg.Client({connectionString,connectionTimeoutMillis:5000,query_timeout:10000});
 c.on('error',()=>{});return c;
};
const lock=async(c,id)=>(await c.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id])).rows[0].acquired;
const product='ci-continuity-fixture';
test('real writer termination, surviving guardian and production state reconstruction', {timeout:180000},async()=>{
 const clients=new Set();
 const open=async(connectionString=url)=>{const c=fresh(connectionString);clients.add(c);await c.connect();return c;};
 const close=async c=>{if(clients.delete(c))await c.end();};
 const adminUrl=new URL(url);adminUrl.pathname='/postgres';
 const admin=await open(adminUrl.href);
 let child,guard,output='',identity;
 try{
  const setup=await open();
  assert.equal((await setup.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n,0,'Expected a new disposable service database.');
  identity=(await setup.query('SELECT current_database() AS database,system_identifier::text AS "systemIdentifier",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS "databaseOid" FROM pg_control_system()')).rows[0];
  await close(setup);
  child=spawn(process.execPath,['--import','tsx','server.ts'],{env:{...process.env,NODE_ENV:'production',PORT:'31087',ARS_LISTEN_HOST:'127.0.0.1',JWT_SECRET:'ci-continuity-6ec527f510634d87aa325c785fa50c66'},stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
  let ready=false;
  for(let i=0;i<180;i++){
   if(child.exitCode!==null)break;
   const bound=output.match(/Server fully functional on http:\/\/127\.0\.0\.1:(\d+)/);
   if(bound?.[1]==='31087'){try{const r=await fetch('http://127.0.0.1:31087/api/ready',{signal:AbortSignal.timeout(1000)});const body=await r.json();if(r.ok&&body.processId===child.pid&&body.businessTrafficAllowed===true){ready=true;break;}}catch{}}
   await sleep(300);
  }
  assert.ok(ready,'Disposable application initialization failed: '+output.slice(-2000));
  child.kill('SIGTERM');
  for(let i=0;i<150&&child.exitCode===null;i++)await sleep(100);
  assert.equal(child.exitCode,0,'Ordinary shutdown must complete before test setup: '+output.slice(-2000));
  const seed=await open();
  await seed.query("INSERT INTO products(id,shop_id,name,sku,brand,category,cost_price,selling_price,quantity,reorder_level,warranty,description) VALUES($1,'shop-main','CI fixture',$1,'CI','Parts',10,20,8,1,'None','Test only')",[product]);
  await close(seed);
  const writer=await open(),guardian=fresh();
  // The continuity guard owns guardian cleanup, including establishment failures.
  assert.equal(await lock(writer,WRITER_ID),true);
  guard=await establishWriterContinuity({writer,guardian,expected:identity,assertLocal:async()=>true});
  assert.equal((await admin.query('SELECT pg_terminate_backend($1::integer) AS terminated',[guard.previous.pid])).rows[0].terminated,true);
  let gone=false;
  for(let i=0;i<100;i++){
   const r=await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1::integer AND backend_start=$2::timestamptz) AS active',[guard.previous.pid,guard.previous.started]);
   if(!r.rows[0].active){gone=true;break;}
   await sleep(100);
  }
  assert.equal(gone,true,'Original writer backend survived termination');
  assert.equal(await guard.assertContinuous(),true);
  const rival=await open();
  assert.equal(await lock(rival,HANDOFF_ID),false,'Guardian must exclude ordinary maintenance/startup');
  const options={guardian:guard.owner,previous:guard.previous,expected:identity,incidentDigest:'a'.repeat(64),assertLocal:async()=>true,assertContinuous:guard.assertContinuous,reconstruct:reconstructProtectedState};
  await rival.query('BEGIN');
  await rival.query('SELECT pg_advisory_xact_lock_shared($1::integer,$2::integer)',[HANDOFF_CLASS,TRANSACTION_FENCE_ID]);
  await assert.rejects(observeContinuityProtectedCandidate({...options,client:fresh()}),/Other database sessions|Outstanding writer/);
  await rival.query('ROLLBACK');await close(rival);
  let restored,handoff;
  const receipt=await observeContinuityProtectedCandidate({...options,client:fresh(),reconstruct:async(c,verify)=>{
   const result=await reconstructProtectedState(c,verify);
   restored=result.state.products.find(p=>p.id===product);
   return result;
  },observeHandoff:async(proof,verify)=>{
   // Query from the separate postgres database, not a new client in the
   // protected fixture database. Inspect actual session locks.
   await verify();
   const locks=await admin.query("SELECT pid,objid::int AS id,mode FROM pg_locks WHERE locktype='advisory' AND database=$1::oid AND classid=$2::oid AND objsubid=2 AND granted AND pid IN ($3::integer,$4::integer) ORDER BY pid,objid",[identity.databaseOid,HANDOFF_CLASS,proof.backendPid,proof.guardianPid]);
   assert.deepEqual(locks.rows.filter(r=>r.pid===proof.backendPid).map(r=>[r.id,r.mode]),[[WRITER_ID,'ExclusiveLock']]);
   assert.deepEqual(locks.rows.filter(r=>r.pid===proof.guardianPid).map(r=>[r.id,r.mode]),[[HANDOFF_ID,'ShareLock']]);
   assert.equal(proof.businessTrafficAllowed,false);
   handoff=proof;
   await verify();return true;
  }});
  assert.equal(restored?.quantity,8);
  assert.equal(handoff?.writerRetained,true);
  assert.equal(receipt.handoffObserved,true);
  assert.equal(receipt.writerRetainedDuringHandoff,true);
  assert.equal(receipt.queryCount,18);
  assert.equal(receipt.businessTrafficAllowed,false);
  assert.equal(receipt.operationalReady,false);
  assert.equal(receipt.automaticReplayAllowed,false);
  // Also simulate loss of both sessions. A reconnected PostgreSQL client
  // must never be mistaken for uninterrupted protection from this witness.
  const lostGuardian=guard.owner;
  assert.equal((await admin.query('SELECT pg_terminate_backend($1::integer) AS terminated',[lostGuardian.pid])).rows[0].terminated,true);
  let guardianGone=false;
  for(let i=0;i<100;i++){
   const r=await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1::integer AND backend_start=$2::timestamptz) AS active',[lostGuardian.pid,lostGuardian.started]);
   if(!r.rows[0].active){guardianGone=true;break;}
   await sleep(100);
  }
  assert.equal(guardianGone,true,'Independent guardian backend survived termination');
  await assert.rejects(guard.assertContinuous());
  // The same diagnostic path must reject a replacement before reconstruction
  // even though PostgreSQL is reachable and the advisory locks are now free.
  let reconstructionAttempted=false;
  await assert.rejects(observeContinuityProtectedCandidate({...options,client:fresh(),reconstruct:async()=>{reconstructionAttempted=true;throw Error('Unexpected reconstruction after continuity loss');}}),/Continuity protection unavailable|Continuous recovery protection unavailable|Connection terminated|terminating connection|Client has encountered a connection error/i);
  assert.equal(reconstructionAttempted,false);
  await guard.close();guard=null;
  const final=await open();
  for(const id of [HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID])assert.equal(await lock(final,id),true,'Diagnostic candidate must release all locks');
  assert.equal((await final.query('SELECT quantity FROM products WHERE id=$1',[product])).rows[0].quantity,8);
  await close(final);
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');for(let i=0;i<50&&child.exitCode===null&&child.signalCode===null;i++)await sleep(100);if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
  if(guard)await guard.close().catch(()=>{});
  for(const c of clients)await c.end().catch(()=>{});
  // The dedicated GitHub Actions service container is destroyed by the runner.
 }
});
