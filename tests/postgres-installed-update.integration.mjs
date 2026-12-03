import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withInstalledUpdateProtection} from '../scripts/installed-update-protection.mjs';
import {openInstalledUpdateJournal} from '../scripts/installed-update-journal.mjs';
import {coordinateInstalledUpdate} from '../scripts/installed-update-coordinator.mjs';
const connection=process.env.DATABASE_URL;
const binding={schema:1,id:'d'.repeat(32),previous:'a'.repeat(64),candidate:'b'.repeat(64),backup:'c'.repeat(64)};
for(const scenario of ['success','candidate-failure','interrupted-switch']){
test('real PostgreSQL installed update rehearsal: '+scenario,{timeout:30000},async()=>{
 const recover=scenario==='interrupted-switch';
 const target=scenario==='success'?binding.candidate:binding.previous;
 const terminalPhase=scenario==='success'?'completed':'rolled-back';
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
      const initial=await store.initialize(binding,'PREPARE VERIFIED UPDATE JOURNAL');
      if(recover){
       await store.appendJournal(initial,{...initial,phase:'switching'});
       selected=binding.candidate;
       const switching=await store.readJournal();
       await store.appendJournal(switching,{...switching,phase:'candidate-selected'});
       store=await openInstalledUpdateJournal(root,s.assertActive);
      }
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
   async verifyReadiness(receipt){return receipt.digest===running&&running===target;},
   async commitOperational(receipt,before,phase){
    // This is a read-only integration fixture, not a real operational commit.
    assert.equal(receipt.digest,target);assert.equal(phase,terminalPhase);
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
  const result=await coordinateInstalledUpdate(adapter,{confirmation:'INSTALL VERIFIED UPDATE',recover});
  assert.deepEqual(result,{status:terminalPhase,digest:target});
  assert.equal(transfers,scenario==='candidate-failure'?2:1);
  assert.equal(await locks(rival,2),true,'Gate released only after scope returns');
  // Read after closure using the fixture's observation callback; never grants startup.
  const reopened=await openInstalledUpdateJournal(root,async()=>true);
  assert.equal((await reopened.readJournal()).phase,terminalPhase);
  assert.equal(selected,target);
 }finally{
  if(child)await child.end().catch(()=>{});
  await rival.end();await rm(root,{recursive:true,force:true});
 }
});
}
