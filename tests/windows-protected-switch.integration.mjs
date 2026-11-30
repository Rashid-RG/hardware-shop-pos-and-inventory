// Native Windows CI: execute actual filesystem switch/rollback fixture under
// real managed-key database locks. Never access installed software or shop data.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {withMaintenanceSession} from '../scripts/database-maintenance-session.mjs';
import {withMaintenanceTableFence} from '../scripts/database-maintenance-table-fence.mjs';
import {HANDOFF_CLASS,HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID} from '../scripts/database-handoff-gate.mjs';
const exec=promisify(execFile);
const fixture=fileURLToPath(new URL('../scripts/rehearse-windows-switch-journal.ps1',import.meta.url));
const enabled=process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted';
test('native Windows pointer switch and rollback execute under real PostgreSQL maintenance protection',{skip:!enabled,timeout:180000},async()=>{
 const connection=process.env.DATABASE_URL;
 assert.equal(connection,'postgresql://postgres@127.0.0.1:55432/hardware_pos_ci','Disposable Windows PostgreSQL required');
 const client=(queryTimeout=15000)=>new pg.Client({connectionString:connection,connectionTimeoutMillis:5000,query_timeout:queryTimeout});
 const setup=client();
 await setup.connect();
 try{
  await setup.query('CREATE TABLE public.ars_windows_switch_fixture (id integer PRIMARY KEY, value text NOT NULL)');
  await setup.query("INSERT INTO public.ars_windows_switch_fixture VALUES (1,'preserved')");
 }finally{await setup.end();}
 try{
  for(const scenario of [
   {args:['-HttpReadiness'],phase:'completed',sequence:3},
   {args:['-Rollback','-HttpReadiness','-CandidateExited'],phase:'rolled-back',sequence:4}
  ]){
   const coordinator=client();
   await withMaintenanceSession(coordinator,'hardware_pos_ci',session=>withMaintenanceTableFence(coordinator,session,async fence=>{
    // Connect only after the initial no-other-clients check has passed.
    const rival=client();
    await rival.connect();
    try{
     const assertBlocked=async()=>{
      await fence.assertActive();
      for(const id of [HANDOFF_ID,WRITER_ID,TRANSACTION_FENCE_ID]){
       const r=await rival.query('SELECT pg_try_advisory_lock($1::integer,$2::integer) AS acquired',[HANDOFF_CLASS,id]);
       assert.equal(r.rows[0].acquired,false,'Competing lease '+id+' must remain unavailable');
      }
      await rival.query("SET lock_timeout='250ms'");
      await assert.rejects(rival.query("UPDATE public.ars_windows_switch_fixture SET value='unexpected' WHERE id=1"),error=>error.code==='55P03');
      await fence.assertActive();
     };
     await assertBlocked();
     // An independent blocking gate request detects even a brief gate release.
     const observer=client(0);await observer.connect();
     let acquired=false,failed=false,queued;
     try{
      const pid=(await observer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      // Disable this client's query timeout for the bounded native rehearsal.
      queued=observer.query('SELECT pg_advisory_lock($1::integer,$2::integer)',[HANDOFF_CLASS,HANDOFF_ID]).then(()=>{acquired=true;},()=>{failed=true;});
      const waiting=async()=>{
       const r=await coordinator.query("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=$1::oid AND objid=$2::oid AND objsubid=2 AND pid=$3::integer AND NOT granted) AS waiting",[HANDOFF_CLASS,HANDOFF_ID,pid]);
       return r.rows[0].waiting===true&&!acquired&&!failed;
      };
      let registered=false;
      for(let i=0;i<100;i++){if(await waiting()){registered=true;break;}await new Promise(r=>setTimeout(r,20));}
      assert.equal(registered,true,'Queued gate contender must be registered');
      const {stdout}=await exec('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',fixture,...scenario.args],{timeout:60000,signal:fence.signal,windowsHide:true,maxBuffer:1024*1024});
      const result=JSON.parse(stdout);
      assert.equal(result.phase,scenario.phase);
      assert.equal(result.sequence,scenario.sequence);
      assert.equal(result.historyVerified,true);
      for(const flag of ['activationAllowed','startupAllowed','rollbackAllowed'])assert.equal(result[flag],false);
      assert.equal(await waiting(),true,'Gate remained held throughout native switch');
      await assertBlocked();
      assert.deepEqual((await coordinator.query('SELECT * FROM public.ars_windows_switch_fixture')).rows,[{id:1,value:'preserved'}]);
     }finally{await observer.end();if(queued)await queued;}
    }finally{await rival.end();}
   }));
  }
 }finally{
  const cleanup=client();await cleanup.connect();
  try{await cleanup.query('DROP TABLE public.ars_windows_switch_fixture');}finally{await cleanup.end();}
 }
});

test('native pointer rollback and authenticated child writer handoff share one continuously retained gate',{skip:!enabled,timeout:120000},async()=>{
 const {mkdir,writeFile,readFile,rm}=await import('node:fs/promises');
 const {join}=await import('node:path');
 const {randomUUID,createHash}=await import('node:crypto');
 const {rehearseActivationTransfer}=await import('../scripts/database-activation-transfer-rehearsal.mjs');
 const id=randomUUID().replaceAll('-',''),root=join(process.env.RUNNER_TEMP,'ars-handoff-native-'+id);
 const old='a'.repeat(64),candidate='b'.repeat(64),receipt={schema:1,kind:'windows-protected-release-selection',switchId:id,selection:{previousBuildDigest:old,candidateDigest:candidate,selectionVerified:true},activationAllowed:false,startupAllowed:false,rollbackAllowed:false,continuousExclusionVerified:false};
 const raw=JSON.stringify(receipt),digest=createHash('sha256').update(raw).digest('hex').toUpperCase();
 const pointer={schema:1,switchId:id,digest:old,selectionDigest:digest,activationAllowed:false};
 await mkdir(root);
 try{
  await writeFile(join(root,'release-selection.json'),raw,{flag:'wx'});
  await writeFile(join(root,'runtime-active.json'),JSON.stringify(pointer),{flag:'wx'});
  await writeFile(join(root,'runtime-switch-journal.json'),JSON.stringify({schema:1,switchId:id,previousDigest:old,candidateDigest:candidate,phase:'prepared',sequence:1,previousJournalDigest:'',selectionDigest:digest,activationAllowed:false}),{flag:'wx'});
  const native=fileURLToPath(new URL('../scripts/rehearse-windows-handoff-pointer.ps1',import.meta.url));
  const stages=[];
  const expected={
   'candidate-selected':['switched',candidate],
   'candidate-returned':['rollback-required',candidate],
   'rollback-selected':['rollback-required',old],
   'rollback-returned':['rolled-back',old]
  };
  const result=await rehearseActivationTransfer(process.env.DATABASE_URL,{releaseDigest:candidate,runtimeDigest:'c'.repeat(64),maintenanceDigest:'d'.repeat(64)},{
   verifyReadiness:true,wrongCandidate:true,rollbackReleaseDigest:old,
   protectedStage:async(phase,evidence)=>{
    if(phase==='candidate-returned')assert.equal(evidence.readinessMismatchObserved,true);
    if(phase==='rollback-returned')assert.equal(evidence.readinessVerified,true);
    if(phase.endsWith('-selected'))assert.equal(evidence.releaseDigest,expected[phase][1]);
    const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',native,'-Control',root,'-Stage',phase],{timeout:15000,windowsHide:true,maxBuffer:65536});
    const state=JSON.parse(stdout);
    assert.deepEqual([state.phase,state.selectedDigest],expected[phase]);
    assert.equal(state.activationAllowed,false);
    assert.equal(state.startupAllowed,false);
    stages.push(phase);
   }
  });
  assert.deepEqual(stages,Object.keys(expected));
  assert.deepEqual(result.protectedReadiness,{candidate:false,rollback:true});
  assert.equal(result.gateObservedAcrossTransitions,true);
  assert.equal(result.coordinatorLeasesReacquiredAfterChildExit,true);
  const final=JSON.parse(await readFile(join(root,'runtime-switch-journal.json'),'utf8'));
  assert.equal(final.phase,'rolled-back');assert.equal(final.sequence,4);
  assert.equal(JSON.parse(await readFile(join(root,'runtime-active.json'),'utf8')).digest,old);
  assert.equal(JSON.parse(await readFile(join(root,'runtime-failed-candidate.json'),'utf8')).digest,candidate);
  assert.equal(await readFile(join(root,'release-selection.json'),'utf8'),raw);
 }finally{await rm(root,{recursive:true,force:true});}
});
