import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withInstalledUpdateProtection} from '../scripts/installed-update-protection.mjs';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
import {coordinateInstalledUpdate} from '../scripts/installed-update-coordinator.mjs';
import {runProtectedInstalledUpdate} from '../scripts/installed-update-transaction.mjs';
const connection=process.env.DATABASE_URL;
const binding={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64),backup:'c'.repeat(64)};
test('real PostgreSQL transition scope and durable rollback coordinator',{timeout:30000},async()=>{
 // Never accept production connection strings or arbitrary test databases.
 assert.equal(connection,'postgresql://postgres:ci-test-only-password@127.0.0.1:5432/hardware_pos_ci');
 const options={connectionString:connection,connectionTimeoutMillis:3000,query_timeout:3000,options:'-c default_transaction_read_only=on'};
 const coordinator=new pg.Client(options),rival=new pg.Client(options);
 let child=null,scope,store;
 const root=await mkdtemp(join(tmpdir(),'ars-pg-update-'));
 const locks=async(c,id)=>(await c.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired;
 const identity=async c=>(await c.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\",pg_backend_pid() AS pid,backend_start::text AS started FROM pg_control_system(),pg_stat_activity WHERE pid=pg_backend_pid()")).rows[0];
 let selected=binding.previous,running=null,hold=true;
 let transfers=0;
 const blocked=async()=>{assert.equal(await locks(rival,2),false);};
 try{
  await rival.connect();
  const expected=await identity(rival);
  const adapter={
   async withProtection(work){
    return withInstalledUpdateProtection(coordinator,expected,{
     assertMaintenanceHold:async()=>hold,
     authenticateChild:async b=>{
      const actual=await identity(child);
      return {...actual,authenticated:true,pid:b.pid,digest:b.digest,backendPid:actual.pid};
     },
     verifyChildStopped:async()=>child===null,
     work:async s=>{
      scope=s;store=await openInstalledUpdateJournal(root,s.assertActive);
      await store.initialize(binding,'PREPARE VERIFIED UPDATE JOURNAL');
      return work(s);
     }
    });
   },
   async readJournal(){return store.readJournal();},
   async appendJournal(a,b){return store.appendJournal(a,b);},
   async verifyBackup(){return true;},
   async verifyReleases(){return true;},
   async selectedDigest(){return selected;},
   async stopAndVerify(){
    if(child){await child.end();child=null;running=null;await scope.reclaimAfterStop();}
    await blocked();return true;
   },
   async selectRelease(from,to){assert.equal(selected,from);assert.equal(child,null);await blocked();selected=to;return true;},
   async startProtected(target){
    assert.equal(selected,target);child=new pg.Client(options);await child.connect();
    await scope.transferToChild({pid:process.pid,digest:target},async()=>{
     await blocked();assert.equal(await locks(child,1),true);assert.equal(await locks(child,3),true);return true;
    });
    transfers++;running=target;await blocked();
    assert.equal(await locks(rival,1),false);assert.equal(await locks(rival,3),false);
    await scope.allowChildInitialization(async authenticated=>{
     assert.equal(authenticated.pid,(await identity(child)).pid);
     await blocked();
     assert.equal((await child.query('SELECT pg_advisory_unlock(1642958133,3) AS released')).rows[0].released,true);
     // A separate application connection can now hold the transaction fence
     // shared while the authenticated child still owns the writer.
     await child.query('BEGIN');
     assert.equal((await child.query('SELECT pg_try_advisory_xact_lock_shared(1642958133,3) AS acquired')).rows[0].acquired,true);
     await child.query('ROLLBACK');
     return true;
    });
    await blocked();assert.equal(await locks(rival,1),false);
    return {pid:process.pid,digest:target};
   },
   async verifyReadiness(receipt){return receipt.digest===running&&running===binding.previous;},
   async commitOperational(receipt,before,phase){
    // This is a read-only integration fixture, not a real operational commit.
    assert.equal(receipt.digest,binding.previous);assert.equal(phase,'rolled-back');
    assert.equal(await store.appendJournal(before,{...before,phase}),true);
    const terminal=await store.readJournal();
    // Reopen the real archive under the commit verifier's short-lived guard.
    // No unconditional protection callback is used during live verification.
    const proof=await scope.verifyChildCommit({before,terminal,
     readJournal:async assertCommitReadActive=>(await openInstalledUpdateJournal(root,assertCommitReadActive)).readJournal(),
     selectedDigest:async()=>selected,
     verifyReadiness:async authenticated=>authenticated.pid===(await identity(child)).pid&&running===receipt.digest
    });
    assert.equal(proof.activationAllowed,false);
    await child.end();child=null;running=null;await scope.reclaimAfterStop();
    await blocked();return true;
   }
  };
  const result=await coordinateInstalledUpdate(adapter,{confirmation:'INSTALL VERIFIED UPDATE'});
  assert.deepEqual(result,{status:'rolled-back',digest:binding.previous});
  assert.equal(transfers,2);
  assert.equal(await locks(rival,2),true,'Gate released only after scope returns');
  // Read after closure using the fixture's observation callback; never grants startup.
  const reopened=await openInstalledUpdateJournal(root,async()=>true);
  assert.equal((await reopened.readJournal()).phase,'rolled-back');
 }finally{
  if(child)await child.end().catch(()=>{});
  await rival.end();await rm(root,{recursive:true,force:true});
 }
});

// This additional test uses actual PostgreSQL advisory leases and the actual
// journal/composition entry. The backup receipt and process operations are
// fixtures: this is not a live installed Windows/Mint acceptance test.
for(const scenario of ['rollback','success','interrupted']) {
test('composed protected transaction: '+scenario+' with real PostgreSQL leases and durable journal',{timeout:30000},async()=>{
 assert.equal(connection,'postgresql://postgres:ci-test-only-password@127.0.0.1:5432/hardware_pos_ci');
 const options={connectionString:connection,connectionTimeoutMillis:3000,query_timeout:3000,options:'-c default_transaction_read_only=on'};
 const coordinator=new pg.Client(options),rival=new pg.Client(options);
 const root=await mkdtemp(join(tmpdir(),'ars-composed-update-'));
 const {backup,...intent}=binding;
 let child=null,selected=intent.previous,mutex=false,stopped=false,running=null;
 const order=[];
 const locks=async(c,id)=>(await c.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired;
 const identity=async c=>(await c.query("SELECT current_database() AS database,system_identifier::text AS \"systemIdentifier\",(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS \"databaseOid\",pg_backend_pid() AS pid,backend_start::text AS started FROM pg_control_system(),pg_stat_activity WHERE pid=pg_backend_pid()")).rows[0];
 const blocked=async()=>assert.equal(await locks(rival,2),false);
 try{
  await rival.connect();const expected=await identity(rival);
  if(scenario==='interrupted'){
   // Seed a real prior transaction that stopped after selecting the candidate.
   // Release its gate as an interrupted coordinator would; retain the journal.
   const prior=new pg.Client(options);
   await withInstalledUpdateProtection(prior,expected,{
    assertMaintenanceHold:async()=>true,
    authenticateChild:async()=>{throw Error('No prior child launched');},
    verifyChildStopped:async()=>true,
    work:async scope=>{
     await blocked();
     const journal=await openInstalledUpdateJournal(root,scope.assertActive);
     let j=await journal.initialize(binding,'PREPARE VERIFIED UPDATE JOURNAL');
     await journal.appendJournal(j,{...j,phase:'switching'});j=await journal.readJournal();
     selected=intent.candidate;
     await journal.appendJournal(j,{...j,phase:'candidate-selected'});
    }
   });
  }
  const platform={
   async withMutex(work){assert.equal(mutex,false);mutex=true;try{return await work();}finally{mutex=false;}},
   async assertMutex(){return mutex;},
   async assertMaintenanceHold(b){return mutex&&b.id===intent.id&&b.previous===intent.previous&&b.candidate===intent.candidate;},
   async quiesceExisting(b){assert.equal(b.backup,undefined);stopped=true;order.push('quiesced');return true;},
   async createFinalBackup(b,scope){assert.equal(stopped,true);assert.equal(b.backup,undefined);await scope.assertActive();await blocked();order.push('final-backup');return {digest:backup,verified:true,quiesced:true};},
   async verifyBackup(j,scope){await scope.assertActive();assert.equal(j.backup,backup);return true;},
   async verifyReleases(j,scope){await scope.assertActive();return j.previous===intent.previous&&j.candidate===intent.candidate;},
   async authenticateChild(b,fixed){assert.equal(fixed.backup,backup);const actual=await identity(child);return {...actual,authenticated:true,pid:b.pid,digest:b.digest,backendPid:actual.pid};},
   async verifyChildStopped(){return child===null;},
   async selectedDigest(){return selected;},
   async stopAndVerify(j,scope){if(child){await child.end();child=null;running=null;await scope.reclaimAfterStop();}await blocked();return true;},
   async selectRelease(from,to,j){assert.equal(j.backup,backup);assert.equal(selected,from);assert.equal(child,null);await blocked();selected=to;order.push(to);return true;},
   async startProtected(target,j,scope){
    assert.equal(selected,target);child=new pg.Client(options);await child.connect();
    await scope.transferToChild({pid:process.pid,digest:target},async()=>{await blocked();assert.equal(await locks(child,1),true);assert.equal(await locks(child,3),true);return true;});
    await scope.allowChildInitialization(async()=>{const r=await child.query('SELECT pg_advisory_unlock(1642958133,3) AS released');return r.rows[0].released;});
    running=target;return {pid:process.pid,digest:target};
   },
   async verifyReadiness(receipt){
    if(scenario==='rollback'&&running===intent.candidate){
     // Real loss of the candidate PostgreSQL writer session before commit.
     await child.end();child=null;running=null;
     throw Error('Candidate exited during protected readiness.');
    }
    return receipt.digest===running&&running===(scenario==='success'?intent.candidate:intent.previous);
   },
   async stopFailedChild(auth,j){assert.equal(auth.digest,intent.candidate);assert.equal(j.phase,'candidate-selected');await blocked();return child===null&&running===null;},
   async verifyCommitReadiness(auth,receipt,terminal){
    assert.equal(terminal.phase,scenario==='success'?'completed':'rolled-back');assert.equal(receipt.digest,scenario==='success'?intent.candidate:intent.previous);
    await blocked();return auth.pid===(await identity(child)).pid&&running===(scenario==='success'?intent.candidate:intent.previous);
   },
   async stopProtectedChild(receipt,terminal){
    assert.equal(terminal.phase,scenario==='success'?'completed':'rolled-back');assert.equal(receipt.digest,running);
    await blocked();await child.end();child=null;running=null;return true;
   }
  };
  const interrupted=scenario==='interrupted';
  const outcome=await runProtectedInstalledUpdate({client:coordinator,expected,archivePath:root,binding:interrupted?binding:intent,platform,confirmation:'INSTALL VERIFIED UPDATE',prepare:!interrupted,recover:interrupted});
  const status=scenario==='success'?'completed':'rolled-back',target=scenario==='success'?intent.candidate:intent.previous;
  assert.deepEqual(outcome,{status,digest:target,activationAllowed:false});
  assert.deepEqual(order,interrupted?['quiesced',intent.previous]:scenario==='success'?['quiesced','final-backup',intent.candidate]:['quiesced','final-backup',intent.candidate,intent.previous]);
  const journal=await openInstalledUpdateJournal(root,async()=>true);
  assert.equal((await journal.readJournal()).backup,backup);assert.equal((await journal.readJournal()).phase,status);
  assert.equal(mutex,false);assert.equal(await locks(rival,2),true);
 }finally{
  if(child)await child.end().catch(()=>{});
  await rival.end();await rm(root,{recursive:true,force:true});
 }
});

}

// An admitted transaction retains its fence even when the dedicated writer
// disconnects. Replacement maintenance cannot pass until that transaction drains.
test('real PostgreSQL fence survives writer disconnect and blocks replacement until drain',{timeout:15000},async()=>{
 assert.equal(connection,'postgresql://postgres:ci-test-only-password@127.0.0.1:5432/hardware_pos_ci');
 const options={connectionString:connection,connectionTimeoutMillis:3000,query_timeout:3000,options:'-c default_transaction_read_only=on'};
 const writer=new pg.Client(options),transaction=new pg.Client(options),rival=new pg.Client(options);
 const {verifyTransactionFenceOwnership}=await import('../backend/transactionFenceOwnership.mjs');
 const lock=async(c,id)=>(await c.query('SELECT pg_try_advisory_lock(1642958133,$1::integer) AS acquired',[id])).rows[0].acquired;
 let writerClosed=false;
 try{
  await writer.connect();await transaction.connect();await rival.connect();
  assert.equal(await lock(writer,1),true);
  await transaction.query('BEGIN');
  assert.equal((await transaction.query('SELECT pg_try_advisory_xact_lock_shared(1642958133,3) AS acquired')).rows[0].acquired,true);
  await verifyTransactionFenceOwnership((sql,values)=>transaction.query(sql,values));
  await writer.end();writerClosed=true;
  assert.equal(await lock(rival,2),true);assert.equal(await lock(rival,1),true);
  assert.equal(await lock(rival,3),false,'surviving transaction blocks exclusive maintenance fence');
  await verifyTransactionFenceOwnership((sql,values)=>transaction.query(sql,values));
  await transaction.query('ROLLBACK');
  await assert.rejects(verifyTransactionFenceOwnership((sql,values)=>transaction.query(sql,values)),/ownership not verified/);
  assert.equal(await lock(rival,3),true);
 }finally{
  if(!writerClosed)await writer.end().catch(()=>{});
  await transaction.end().catch(()=>{});await rival.end().catch(()=>{});
 }
});
