// Disposable hosted CI only. Never point this at an installed shop.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {checkpointName,createDisposableIdlePublicationCheckpoint,readDesktopEvidence,parseDesktopEvidence} from '../scripts/windows-desktop-session-checkpoint.mjs';
import {retainWriterLossObservation} from '../scripts/writer-loss-activity-observation.mjs';
import {validateLiveIdleIncident} from '../scripts/live-idle-incident-evidence.mjs';
import {retainFullOutageRehearsalSettlement,observeFullOutagePublicationRehearsal,finalizeFullOutagePublicationRehearsal,rehearseFullOutagePublicationPreparation,rehearseIdleOperationalPublication,rehearseIdleOperationalFinalization,observeIdlePublicationProtection,assertNoUnsettledIdlePublication,rehearseIdlePublicationSettlement} from '../scripts/idle-operational-publication.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
import pg from 'pg';
import {establishWriterContinuity} from '../scripts/writer-continuity-guard.mjs';
import {observeContinuityProtectedCandidate,rehearseContinuityWriterTransfer,transferLiveContinuityWriter} from '../scripts/continuity-protected-candidate.mjs';
import {HANDOFF_CLASS,HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID} from '../scripts/database-handoff-gate.mjs';
import {observeFullOutageIdleDatabase,retryIdleOutageObservation,rehearseFullOutageWriterHandover} from '../scripts/full-outage-idle-review.mjs';
import {captureIdleTableEvidence,compareIdleTableEvidence,captureIdleCatalogEvidence,compareIdleCatalogEvidence} from '../scripts/idle-table-content-evidence.mjs';
import {reconstructProtectedState} from '../backend/normalizedState.ts';
const url='postgresql://postgres:ci-continuity-only@127.0.0.1:55433/hardware_pos_ars';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.DATABASE_URL!==url||process.platform!=='linux')throw Error('Disposable hosted continuity CI required.');
const fresh=(connectionString=url)=>{
 const c=new pg.Client({connectionString,connectionTimeoutMillis:5000,query_timeout:10000});
 c.on('error',()=>{});return c;
};
const lock=async(c,id)=>(await c.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id])).rows[0].acquired;
const product='ci-continuity-fixture';
const docker=promisify(execFile);
async function assertDisposableRestartContainer(){
 const id=process.env.ARS_CI_CONTINUITY_CONTAINER;
 if(!/^[a-f0-9]{64}$/.test(id??''))throw Error('Exact disposable PostgreSQL service container required.');
 const {stdout}=await docker('docker',['inspect',id],{timeout:10000});
 const rows=JSON.parse(stdout),c=rows[0];
 if(rows.length!==1||c.Id!==id||c.Config.Image!=='postgres:16-alpine'||c.State.Running!==true||
  !['POSTGRES_DB=hardware_pos_ars','POSTGRES_USER=postgres','POSTGRES_PASSWORD=ci-continuity-only'].every(v=>c.Config.Env.includes(v))||
  !c.NetworkSettings.Ports?.['5432/tcp']?.some(p=>p.HostPort==='55433'))throw Error('Refusing to restart an unverified database service.');
 return id;
}

test('real writer termination, surviving guardian and production state reconstruction', {timeout:180000},async()=>{
 const clients=new Set();
 const open=async(connectionString=url)=>{const c=fresh(connectionString);clients.add(c);await c.connect();return c;};
 const close=async c=>{if(clients.delete(c))await c.end();};
 const adminUrl=new URL(url);adminUrl.pathname='/postgres';
 const admin=await open(adminUrl.href);
 let child,guard,fixtureRoot,output='',identity;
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
  // Read-only fingerprints must detect changes outside the normalized loader.
  const scan=async()=>{
   await seed.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   try{return await captureIdleTableEvidence(seed,async()=>{});}
   finally{await seed.query('ROLLBACK');}
  };
  await seed.query('CREATE TABLE ci_outage_evidence_fixture (id integer PRIMARY KEY, value text)');
  await seed.query("INSERT INTO ci_outage_evidence_fixture VALUES (1,'before')");
  const before=await scan();
  assert.equal(compareIdleTableEvidence(before,await scan()),'matched');
  await seed.query("UPDATE ci_outage_evidence_fixture SET value='after' WHERE id=1");
  assert.equal(compareIdleTableEvidence(before,await scan()),'different');
  await seed.query('DROP TABLE ci_outage_evidence_fixture');
  await seed.query('CREATE SEQUENCE ci_outage_sequence_fixture');
  const scanCatalog=async()=>{
   await seed.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   try{return await captureIdleCatalogEvidence(seed,async()=>{});}
   finally{await seed.query('ROLLBACK');}
  };
  const beforeSequence=await scanCatalog();
  assert.equal(compareIdleCatalogEvidence(beforeSequence,await scanCatalog()),'matched');
  await seed.query("SELECT nextval('ci_outage_sequence_fixture')");
  assert.equal(compareIdleCatalogEvidence(beforeSequence,await scanCatalog()),'different');
  await seed.query('DROP SEQUENCE ci_outage_sequence_fixture');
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
  // Rehearse ownership of the exact replacement session; production entry
  // must remain locked even on this disposable runner.
  await assert.rejects(transferLiveContinuityWriter({...options,client:fresh(),observeHandoff:async()=>true},()=>true),/awaits native acceptance/);
  await assert.rejects(rehearseContinuityWriterTransfer({...options,client:fresh(),observeHandoff:async()=>true},()=>false),/ownership transfer not accepted/);
  // Exercise the actual on-disk checkpoint and publication functions while
  // the same replacement session remains open. This directory is disposable;
  // no native installation, live policy override or application release.
  fixtureRoot=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'ars-idle-publication-test-')));
  const pipe='ars-pos-'+randomUUID().replaceAll('-',''),pid=process.pid;
  const binding={project:fixtureRoot,runtime:fixtureRoot,version:'fixture',database:identity};
  const checkpointFile=path.join(fixtureRoot,checkpointName(pipe));
  const checkpoint=createDisposableIdlePublicationCheckpoint({file:checkpointFile,identity:{...binding,pid,pipe},mayIdle:()=>true});
  const write=(name,record)=>{
   const file=path.join(fixtureRoot,name);
   fs.writeFileSync(file,JSON.stringify(record)+'\n',{flag:'wx'});
   return readDesktopEvidence(file);
  };
  checkpoint.startupFinished();
  const observed=checkpoint.observeBeforeWriterLoss();
  assert.equal(observed.activity,'idle-observed');
  checkpoint.invalidate();
  const marker=write('.ars-writer-loss.json',{schema:1,pid,reason:'writer-lease-lost',reconciliationRequired:true});
  retainWriterLossObservation(fixtureRoot,pid,observed);
  const activity=readDesktopEvidence(path.join(fixtureRoot,'writer-loss-observation-'+marker.digest+'.json'));
  const instance=write('instance.json',{schema:1,pid,pipe,project:fixtureRoot,startedUtc:'12345'});
  const busy=readDesktopEvidence(checkpointFile);
  const evidence=validateLiveIdleIncident({incident:parseDesktopEvidence(marker),observation:parseDesktopEvidence(activity),instance:parseDesktopEvidence(instance),invalidatedCheckpoint:parseDesktopEvidence(busy),binding,pid,pipe,incidentDigest:marker.digest,observationDigest:activity.digest,instanceDigest:instance.digest,checkpointDigest:busy.digest});
  const handoffName='continuity-handoff-'+marker.digest+'-'+randomUUID()+'.json';
  let retainedHandoff;
  const transferred=fresh();
  clients.add(transferred);
  let activeWriter,acceptedState,writerFailed=false;
  const transfer=await rehearseContinuityWriterTransfer({...options,incidentDigest:marker.digest,client:transferred,observeHandoff:async(proof,verify)=>{
   await verify();assert.equal(proof.businessTrafficAllowed,false);
   retainedHandoff=write(handoffName,{...proof,liveIdleEvidence:evidence});
   await verify();return true;
  }},({client,state,observation})=>{
   assert.equal(client,transferred);
   assert.equal(observation.writerRetained,true);
   assert.equal(observation.businessTrafficAllowed,false);
   client.on('error',()=>{writerFailed=true;});client.on('end',()=>{writerFailed=true;});
   activeWriter=client;acceptedState=state;
   return true;
  });
  assert.equal(transfer.writerOwnershipTransferred,true);
  assert.equal(transfer.businessTrafficAllowed,false);
  assert.equal(activeWriter,transferred);
  assert.equal(acceptedState.products.find(p=>p.id===product).quantity,8);
  const verifyTransferred=async()=>{
   assert.equal(writerFailed,false);
   assert.equal(await guard.assertContinuous(),true);
   const proof=await activeWriter.query("SELECT pg_backend_pid() AS pid, EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND mode='ExclusiveLock' AND granted) AS owned",[HANDOFF_CLASS,WRITER_ID]);
   assert.equal(proof.rows[0].pid,transfer.backendPid);
   assert.equal(proof.rows[0].owned,true);
  };
  await verifyTransferred();
  const publication=await rehearseIdleOperationalPublication(fixtureRoot,{incidentDigest:marker.digest,activityDigest:activity.digest,handoffName,handoffDigest:retainedHandoff.digest},{
   signal:new AbortController().signal,
   assertProtected:async()=>{await verifyTransferred();return readDesktopEvidence(checkpointFile).digest===busy.digest;}
  });
  const holdFile=path.join(fixtureRoot,'.ars-writer-recovery-pending.json');
  const hold=readDesktopEvidence(holdFile);
  const assertProtected=()=>!writerFailed&&readDesktopEvidence(holdFile).digest===hold.digest;
  await verifyTransferred();
  const rearmed=checkpoint.rearmAfterProtectedIdlePublication({evidence,publication,assertProtected});
  assert.equal(rearmed.state,'idle-checkpoint-rearmed-busy');
  assert.equal(rearmed.businessTrafficAllowed,false);
  assert.equal(parseDesktopEvidence(readDesktopEvidence(checkpointFile)).phase,'busy');
  assert.equal(rearmed.sequence,evidence.sequence+2);
  assert.throws(()=>checkpoint.rearmAfterProtectedIdlePublication({evidence,publication,assertProtected}),/cannot be rearmed/);
  assert.equal(assertProtected(),true);
  // The following is a direct disposable SQL transaction, not POS billing.
  // The publication hold remains intact throughout the exercise.
  const transaction=await open();
  await transaction.query('BEGIN');
  await transaction.query('SELECT pg_advisory_xact_lock_shared($1::integer,$2::integer)',[HANDOFF_CLASS,TRANSACTION_FENCE_ID]);
  try{
   await verifyTransferred();
   const changed=await transaction.query('UPDATE products SET quantity=quantity-1 WHERE id=$1 AND quantity=8 RETURNING quantity',[product]);
   assert.equal(changed.rowCount,1);assert.equal(changed.rows[0].quantity,7);
   await verifyTransferred();
   await transaction.query('COMMIT');
  }catch(error){await transaction.query('ROLLBACK');throw error;}
  await close(transaction);
  await verifyTransferred();
  assert.equal((await activeWriter.query('SELECT quantity FROM products WHERE id=$1',[product])).rows[0].quantity,7);
  assert.equal(assertProtected(),true);
  // The final boundary is exercised with the same live replacement writer
  // and a disposable on-disk checkpoint. Never enable the production policy.
  await verifyTransferred();
  const publicationBinding={incidentDigest:marker.digest,activityDigest:activity.digest,handoffName,handoffDigest:retainedHandoff.digest};
  assert.equal(observeIdlePublicationProtection(fixtureRoot,publicationBinding).state,'publication-hold-retained');
  const finalized=rehearseIdleOperationalFinalization(fixtureRoot,publicationBinding,rearmed,{signal:new AbortController().signal,assertProtected,assertRearmedCheckpoint:record=>{
   const saved=readDesktopEvidence(checkpointFile),data=parseDesktopEvidence(saved);
   return saved.digest===record.checkpointDigest&&data.phase==='busy'&&data.sequence===record.sequence&&data.pid===pid&&data.pipe===pipe;
  }});
  assert.equal(finalized.state,'idle-publication-finalized');
  assert.equal(finalized.businessTrafficAllowed,false);
  assert.equal(fs.existsSync(holdFile),false);
  const completion=path.join(fixtureRoot,'idle-publication-'+marker.digest,'publication-completed.json');
  assert.equal(readDesktopEvidence(completion).digest,finalized.completionDigest);
  assert.equal(checkpoint.finishProtectedIdlePublication(rearmed,()=>!writerFailed&&!fs.existsSync(holdFile)&&readDesktopEvidence(completion).digest===finalized.completionDigest),true);
  const settledSaved=readDesktopEvidence(checkpointFile),settledRecord=parseDesktopEvidence(settledSaved);
  assert.equal(settledRecord.phase,'idle');
  assert.throws(()=>assertNoUnsettledIdlePublication(fixtureRoot),/Startup blocked/);
  await verifyTransferred();
  assert.equal(rehearseIdlePublicationSettlement(fixtureRoot,finalized,rearmed,{phase:settledRecord.phase,sequence:settledRecord.sequence,checkpointDigest:settledSaved.digest},()=>!writerFailed&&readDesktopEvidence(checkpointFile).digest===settledSaved.digest&&readDesktopEvidence(completion).digest===finalized.completionDigest),true);
  assert.equal(assertNoUnsettledIdlePublication(fixtureRoot),true);
  assert.throws(()=>checkpoint.finishProtectedIdlePublication(rearmed,()=>true),/cannot settle/);
  await verifyTransferred();
  await close(transferred);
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
  // This fixture uses the actual PostgreSQL maintenance scope after both
  // protection sessions have been terminated. Local incident evidence is
  // synthetic; no installed incident is cleared or application reopened.
  const outageOptions={binding,evidence,assertLocal:()=>true,reconstruct:reconstructProtectedState};
  const rivalAfterLoss=await open();
  assert.equal(await lock(rivalAfterLoss,HANDOFF_ID),true);
  await assert.rejects(observeFullOutageIdleDatabase({...outageOptions,client:fresh()}),/handoff gate is already held/);
  await close(rivalAfterLoss);
  const beforeReview=await open();
  let outageBaseline;
  await beforeReview.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try{
   const projection=(await reconstructProtectedState(beforeReview,async()=>{})).observation;
   outageBaseline={digest:'f'.repeat(64),observationDigest:projection.observationDigest,tableEvidence:await captureIdleTableEvidence(beforeReview,async()=>{}),catalogEvidence:await captureIdleCatalogEvidence(beforeReview,async()=>{})};
  }finally{await beforeReview.query('ROLLBACK');await close(beforeReview);}
  const outage=await observeFullOutageIdleDatabase({...outageOptions,client:fresh(),baseline:outageBaseline});
  assert.equal(outage.databaseIdentityMatched,true);
  assert.equal(outage.exclusiveReviewCompleted,true);
  assert.equal(outage.preOutageProjectionMatched,true);
  assert.equal(outage.publicTableBaselineStatus,'matched');
  assert.equal(outage.catalogBaselineStatus,'matched');
  assert.equal(outage.continuousWitnessVerified,false);
  for(const k of ['startupAllowed','recoveryAllowed','operationalReady','businessTrafficAllowed','automaticReplayAllowed','accountingVerified'])assert.equal(outage[k],false);
  // Focused recovery CI supplies its exact service ID; ordinary full CI
  // still exercises all existing continuity assertions without Docker restart.
  if(process.env.ARS_CI_CONTINUITY_CONTAINER!==undefined){
   // Real database service outage, not merely termination of a backend.
   // The exact Actions-owned service ID and its isolated configuration are
   // verified before any Docker action. Never target an installed database.
   const service=await assertDisposableRestartContainer();
   const restartWriter=await open();
   assert.equal(await lock(restartWriter,WRITER_ID),true);
   guard=await establishWriterContinuity({writer:restartWriter,guardian:fresh(),expected:identity,assertLocal:async()=>true});
   const oldStart=(await restartWriter.query('SELECT pg_postmaster_start_time()::text AS started')).rows[0].started;
   await close(admin);
   let stopped=false;
   try{
    await docker('docker',['stop','--time','10',service],{timeout:25000});
    stopped=true;
    const unavailable=fresh();
    try{await assert.rejects(unavailable.connect());}finally{await unavailable.end().catch(()=>{});}
    await assert.rejects(guard.assertContinuous());
   }finally{
    if(stopped)await docker('docker',['start',service],{timeout:25000});
   }
   await guard.close();guard=null;
   await close(restartWriter);
   const recovered=await retryIdleOutageObservation({eligible:()=>true,observe:async()=>{
    const probe=fresh();
    try{
     await probe.connect();
     const now=(await probe.query('SELECT pg_postmaster_start_time()::text AS started')).rows[0].started;
     assert.notEqual(now,oldStart,'PostgreSQL must have restarted');
    }finally{await probe.end().catch(()=>{});}
    return observeFullOutageIdleDatabase({...outageOptions,client:fresh(),baseline:outageBaseline});
   },intervalMs:1000,windowMs:60000});
   assert.ok(recovered,'Protected observation must complete after actual restart');
   assert.equal(recovered.publicTableBaselineStatus,'matched');
   assert.equal(recovered.catalogBaselineStatus,'matched');
   assert.equal(recovered.preOutageProjectionMatched,true);
   assert.equal(recovered.continuousWitnessVerified,false);
   assert.equal(recovered.businessTrafficAllowed,false);
  }
  // Rehearse a fresh writer and guardian under the same exclusive review.
  // Baseline comes from the disposable fixture, not real production evidence.
  for(const baseline of [undefined,{...outageBaseline,catalogEvidence:undefined},{...outageBaseline,catalogEvidence:{...outageBaseline.catalogEvidence,sequenceDigest:'0'.repeat(64)}},{...outageBaseline,observationDigest:'0'.repeat(64)},{...outageBaseline,tableEvidence:{...outageBaseline.tableEvidence,digest:'0'.repeat(64)}}]){
   await assert.rejects(rehearseFullOutageWriterHandover({...outageOptions,client:fresh(),guardian:fresh(),baseline}),/Matching baseline and structural evidence required/);
   const released=await open();
   try{for(const id of [HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID])assert.equal(await lock(released,id),true,'Rejected handover must release every lock');}
   finally{await close(released);}
  }
  // A competing idle client without any writer lock must still prevent
  // exclusive review. The CI health probe runs against the separate admin DB.
  const unexpected=await open();
  try{
   await assert.rejects(rehearseFullOutageWriterHandover({...outageOptions,client:fresh(),guardian:fresh(),baseline:outageBaseline}),/Other database clients or prepared transactions detected/);
  }finally{await close(unexpected);}
  const competing=await open();
  try{
   assert.equal(await lock(competing,WRITER_ID),true);
   await assert.rejects(rehearseFullOutageWriterHandover({...outageOptions,client:fresh(),guardian:fresh(),baseline:outageBaseline}),/Replacement ownership unavailable/);
  }finally{await close(competing);}
  // A persistent administrative-database probe must not interfere with
  // exclusive shop review, while the preceding unexpected shop client must.
  const separateHealthProbe=await open(adminUrl.href);
  assert.equal((await separateHealthProbe.query('SELECT current_database() AS name')).rows[0].name,'postgres');
  const handover=await rehearseFullOutageWriterHandover({...outageOptions,client:fresh(),guardian:fresh(),baseline:outageBaseline,exerciseReplacement:async({client,state,observation,handoff,signal,verify})=>{
   assert.equal(observation.businessTrafficAllowed,false);
   assert.equal(state.products.find(p=>p.id===product)?.quantity,7);
   await verify();
   // Exercise an actual fenced write on the retained replacement session,
   // rolling back unconditionally. This is not a POS sale or release.
   await client.query('BEGIN');
   try{
    await client.query('SELECT pg_advisory_xact_lock_shared($1::integer,$2::integer)',[HANDOFF_CLASS,TRANSACTION_FENCE_ID]);
    const updated=await client.query('UPDATE products SET quantity=quantity-1 WHERE id=$1 AND quantity=7 RETURNING quantity',[product]);
    assert.equal(updated.rowCount,1);assert.equal(updated.rows[0].quantity,6);
    await verify();
   }finally{await client.query('ROLLBACK');}
   assert.equal((await client.query('SELECT quantity FROM products WHERE id=$1',[product])).rows[0].quantity,7);
   await verify();
   // Use a separate disposable directory for the full outage publication.
   // Replay only the synthetic incident files, never a shop's recovery data.
   const root=fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(),'ars-idle-publication-test-')));
   try{
    // Reconstruct the exact original checkpoint sequence in a separate
    // disposable file, then consume its actual rearm tracker.
    const outageCheckpointFile=path.join(root,checkpointName(pipe));
    const originalIdle=JSON.parse(Buffer.from(parseDesktopEvidence(activity).checkpointSnapshot,'base64'));
    const {schema,kind,sequence,phase,activationAllowed,...checkpointIdentity}=originalIdle;
    const outageCheckpoint=createDisposableIdlePublicationCheckpoint({file:outageCheckpointFile,identity:checkpointIdentity,mayIdle:()=>true});
    outageCheckpoint.startupFinished();
    assert.equal(readDesktopEvidence(outageCheckpointFile).digest,evidence.idleCheckpointDigest);
    assert.equal(outageCheckpoint.observeBeforeWriterLoss().activity,'idle-observed');
    outageCheckpoint.invalidate();
    assert.equal(readDesktopEvidence(outageCheckpointFile).digest,evidence.checkpointDigest);
    fs.writeFileSync(path.join(root,'.ars-writer-loss.json'),marker.raw,{flag:'wx'});
    fs.writeFileSync(path.join(root,'writer-loss-observation-'+marker.digest+'.json'),activity.raw,{flag:'wx'});
    const name='full-outage-handoff-'+marker.digest+'-'+randomUUID()+'.json';
    const handoffPath=path.join(root,name);
    const fd=fs.openSync(handoffPath,'wx',0o600);
    try{fs.writeFileSync(fd,JSON.stringify(handoff)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    const retained=readDesktopEvidence(handoffPath);
    const publicationBinding={incidentDigest:marker.digest,activityDigest:activity.digest,handoffName:name,handoffDigest:retained.digest};
    const prepared=await rehearseFullOutagePublicationPreparation(root,publicationBinding,{signal,assertProtected:async()=>{await verify();return true;}});
    assert.equal(prepared.startupHoldRetained,true);
    assert.equal(prepared.businessTrafficAllowed,false);
    assert.equal(fs.existsSync(path.join(root,'.ars-writer-loss.json')),false);
    assert.equal(fs.existsSync(path.join(root,'.ars-writer-recovery-pending.json')),true);
    assert.throws(()=>assertNoUnsettledIdlePublication(root),/Startup blocked/);
    assert.equal(readDesktopEvidence(path.join(root,'idle-publication-'+marker.digest,'handoff.json')).digest,retained.digest);
    await verify();
    const held=()=>!signal.aborted&&observeFullOutagePublicationRehearsal(root,publicationBinding).state==='publication-hold-retained';
    const rearmed=outageCheckpoint.rearmAfterProtectedIdlePublication({evidence,publication:prepared,assertProtected:held});
    await verify();
    const finalized=finalizeFullOutagePublicationRehearsal(root,publicationBinding,rearmed,{signal,assertProtected:held,assertRearmedCheckpoint:r=>{
     const saved=readDesktopEvidence(outageCheckpointFile),record=parseDesktopEvidence(saved);
     return saved.digest===r.checkpointDigest&&record.phase==='busy'&&record.sequence===r.sequence;
    }});
    assert.equal(finalized.state,'full-outage-rehearsal-finalized');
    assert.equal(finalized.businessTrafficAllowed,false);
    assert.equal(fs.existsSync(path.join(root,'.ars-writer-recovery-pending.json')),false);
    assert.equal(parseDesktopEvidence(readDesktopEvidence(outageCheckpointFile)).phase,'busy');
    assert.throws(()=>assertNoUnsettledIdlePublication(root),/Startup blocked/);
    await verify();
    const completion=path.join(root,'idle-publication-'+marker.digest,'publication-completed.json');
    const owned=()=>!signal.aborted&&readDesktopEvidence(completion).digest===finalized.completionDigest;
    assert.equal(outageCheckpoint.finishProtectedIdlePublication(rearmed,owned),true);
    const settledSaved=readDesktopEvidence(outageCheckpointFile),settledRecord=parseDesktopEvidence(settledSaved);
    assert.equal(retainFullOutageRehearsalSettlement(root,finalized,rearmed,{phase:settledRecord.phase,sequence:settledRecord.sequence,checkpointDigest:settledSaved.digest},()=>owned()&&readDesktopEvidence(outageCheckpointFile).digest===settledSaved.digest),true);
    assert.throws(()=>assertNoUnsettledIdlePublication(root),/Startup blocked/);
    await verify();
   }finally{fs.rmSync(root,{recursive:true,force:true});}
   return true;
  }});
  assert.equal(handover.replacementExercised,true);
  assert.equal(handover.writerOwnershipTransferred,false);
  await close(separateHealthProbe);
  await assert.rejects(rehearseFullOutageWriterHandover({...outageOptions,client:fresh(),guardian:fresh(),baseline:outageBaseline,exerciseReplacement:async()=>false}),/Disposable replacement exercise not accepted/);
  assert.equal(handover.newGuardianEstablished,true);
  assert.equal(handover.writerRetained,true);
  assert.equal(handover.transactionFenceReleased,true);
  assert.equal(handover.continuousWitnessVerified,false);
  assert.equal(handover.businessTrafficAllowed,false);
  const final=await open();
  for(const id of [HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID])assert.equal(await lock(final,id),true,'Diagnostic candidate must release all locks');
  assert.equal((await final.query('SELECT quantity FROM products WHERE id=$1',[product])).rows[0].quantity,7);
  await close(final);
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');for(let i=0;i<50&&child.exitCode===null&&child.signalCode===null;i++)await sleep(100);if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
  if(guard)await guard.close().catch(()=>{});
  for(const c of clients)await c.end().catch(()=>{});
  if(fixtureRoot)fs.rmSync(fixtureRoot,{recursive:true,force:true});
  // The dedicated GitHub Actions service container is destroyed by the runner.
 }
});
