import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {buildDigest} from '../scripts/windows-repair-build-switch.mjs';
import {recordRepairStartupAttempt,captureRepairStartupEvidence} from '../scripts/windows-repair-startup-evidence.mjs';
import {prepareRepairRestart} from '../scripts/windows-repair-restart-preparation.mjs';
import {retainRepairCompletion,inspectRepairCompletion} from '../scripts/windows-repair-completion.mjs';
import {retainProtectedSpawn} from '../scripts/installed-process-recovery.mjs';
import {windowsRepairExecutionEnabled} from '../scripts/windows-repair-startup-policy.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'ars-repair-startup-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const state=join(root,'state'),control=join(state,'desktop-control'),project=join(root,'project');
 const repairId='a'.repeat(32),repairFolder='repair-preparation-'+repairId,folder=join(state,repairFolder);
 for(const dir of [state,control,project,folder,join(project,'dist')])await mkdir(dir);
 const source='fixture: never executed';
 await writeFile(join(project,'dist','server.cjs'),source);
 await writeFile(join(project,'dist','index.html'),'fixture');
 await writeFile(join(project,'package.json'),JSON.stringify({version:'1.0.1'}));
 await writeFile(join(project,'.env.local'),'SYNTHETIC=1');
 const save=async(dir,name,data)=>{
  const raw=JSON.stringify(data)+'\n';
  await writeFile(join(dir,name),raw);
  return sha(raw);
 };
 const candidateDigest=await buildDigest(join(project,'dist')),previousDigest='b'.repeat(64);
 const db={database:'hardware_pos_ars',databaseOid:'12345',systemIdentifier:'1234567890123456789'};
 const binding={project,repairId,previousDigest,candidateDigest,...db};
 const flags={activationAllowed:false,startupAllowed:false,repairApplied:false,rollbackAllowed:false};
 const rollbackReceiptDigest=await save(folder,'rollback-preparation.json',{schema:1,kind:'windows-repair-rollback-preparation',repairSpecificRollbackTested:true,...flags});
 const planDigest=await save(folder,'activation-plan.json',{schema:1,kind:'windows-repair-activation-plan',repairFolder,observationOnly:true,previousProject:project,previousBuildDigest:previousDigest,rollbackReceiptDigest,repairDependencyImageId:'sha256:'+'c'.repeat(64),fileSwitchAllowed:false,nativeHostRepairCertified:false,continuousExclusionVerified:false,...flags});
 const hold=await save(control,'maintenance.json',{schema:1,project,activationApproved:false});
 const proof=await save(control,'maintenance-shutdown.json',{schema:1,project,shutdownVerified:true,activationApproved:false});
 await save(folder,'native-staging-observation.json',{schema:1,kind:'windows-staged-repair-observation',repairFolder,project,previousDigest,candidateDigest,planDigest,shutdownDigest:hold.toUpperCase()+':'+proof.toUpperCase(),testedImageId:'sha256:'+'c'.repeat(64),nativeSyntaxVerified:true,nativeStartupVerified:false,...flags});
 const {repairId:_,...executionBinding}=binding;
 await save(control,'repair-interrupted.json',{schema:1,kind:'windows-repair-interruption',phase:'pre-activation',repairFolder,executionBinding,rollbackReceiptDigest,...flags});
 await save(control,'database-binding.json',{schema:1,activationAllowed:false,...db,port:5433,volume:'ars-windows-pilot_pilot_pgdata'});
 const loc={platform:'win32',state,control};
 const controller=new AbortController();
 const scope={owner:{pid:123,started:'fixture',database:db.database,databaseOid:db.databaseOid},signal:controller.signal,assertActive:async()=>true};
 const options={binding,target:candidateDigest,serverDigest:sha(source),scope,assertNative:async()=>true};
 const record=()=>recordRepairStartupAttempt(loc,options);
 const capture=a=>captureRepairStartupEvidence(loc,{id:a.id,role:a.attempt,revision:a.revision,project,version:a.version,serverDigest:a.serverDigest});
 return {loc,project,folder,control,binding,controller,options,record,capture};
}
test('repair authorization is exact, durable and non-authorizing',async t=>{
 const f=await fixture(t);
 const a=await f.record();
 assert.equal(a.activationAllowed,false);
 assert.equal(a.businessTrafficAllowed,false);
 const e=f.capture(a);
 assert.equal(e.assertCurrent(),true);
 assert.equal(await e.verifySelectedJournal(async()=>true),true);
 const b=await f.record();
 assert.notEqual(a.revision,b.revision);
 assert.equal(f.capture(b).assertCurrent(),true);
});
test('configuration, hold and unrelated recovery changes block the exact attempt',async t=>{
 const f=await fixture(t),a=await f.record(),e=f.capture(a);
 const config=join(f.project,'.env.local'),before=await readFile(config);
 await writeFile(config,'SYNTHETIC=changed');
 assert.throws(e.assertCurrent,/mismatch/);
 await writeFile(config,before);
 assert.equal(e.assertCurrent(),true);
 await writeFile(join(f.control,'installed-update-pending.json'),'{}');
 assert.throws(e.assertCurrent,/Unrelated recovery/);
});
test('altered executable and lost protection reject startup preparation',async t=>{
 const f=await fixture(t);
 await writeFile(join(f.project,'dist','server.cjs'),'changed');
 await assert.rejects(f.record(),/Selected repair build mismatch/);
 f.controller.abort();
 await assert.rejects(f.record(),/protection lost/);
});
test('readiness cannot proceed if the selected build changes after preparation',async t=>{
 const f=await fixture(t),e=f.capture(await f.record());
 await writeFile(join(f.project,'dist','index.html'),'changed');
 await assert.rejects(e.verifySelectedJournal(async()=>true),/selection or gate changed/);
});
test('repair execution policy remains disabled for this acceptance branch',()=>{
 assert.equal(windowsRepairExecutionEnabled,false);
});

test('completed repair is reverified without removing any maintenance evidence',async t=>{
 const f=await fixture(t),a=await f.record();
 // Reserve a synthetic PID that is absent on the test host. Never terminate a process.
 let pid;
 for(let i=2147483647;i>2147483600;i--){
  try{process.kill(i,0);}catch(error){if(error.code==='ESRCH'){pid=i;break;}}
 }
 assert.ok(pid,'Fixture requires an absent process identifier');
 await retainProtectedSpawn({folder:f.folder,intent:a,role:a.attempt,revision:a.revision,pid,scope:f.options.scope});
 const receipt=await retainRepairCompletion({state:f.loc.state,binding:f.binding,status:'candidate-verified',readiness:{digest:a.releaseDigest,pid,attemptRevision:a.revision,businessTrafficAllowed:false},scope:f.options.scope,assertStopped:async()=>true});
 const review=()=>inspectRepairCompletion({loc:f.loc,folder:'repair-preparation-'+f.binding.repairId,project:f.project,scope:f.options.scope,assertStopped:async()=>true,expected:a.database});
 const before=await readFile(join(f.control,'repair-interrupted.json'));
 const observed=await review();
 assert.equal(observed.receiptDigest,receipt.receiptDigest);
 assert.equal(observed.completionMatched,true);
 assert.equal(observed.activationAllowed,false);
 assert.equal(observed.businessTrafficAllowed,false);
 assert.deepEqual(await readFile(join(f.control,'repair-interrupted.json')),before);
 const prepare=()=>prepareRepairRestart({loc:f.loc,folder:'repair-preparation-'+f.binding.repairId,project:f.project,scope:f.options.scope,assertStopped:async()=>true,expected:a.database});
 const prepared=await prepare();
 assert.equal(prepared.archiveVerified,true);
 assert.equal(prepared.startupAllowed,false);
 assert.equal(prepared.businessTrafficAllowed,false);
 assert.deepEqual(await prepare(),prepared,'retry preserves exact restart preparation');
 for(const name of ['repair-interrupted.json','maintenance.json','maintenance-shutdown.json']){
  assert.deepEqual(await readFile(join(f.folder,'restart-archived-'+name)),await readFile(join(f.control,name)));
 }
 await writeFile(join(f.folder,'restart-archived-maintenance.json'),'{}');
 await assert.rejects(prepare(),/Retained repair restart archive differs/);
 assert.deepEqual(await readFile(join(f.control,'repair-interrupted.json')),before);
 await writeFile(join(f.folder,'repair-completion-invalid.json'),'{}');
 await assert.rejects(review(),/Ambiguous repair completion/);
 assert.deepEqual(await readFile(join(f.control,'repair-interrupted.json')),before);
});
test('no completion record means no reopening authorization',async t=>{
 const f=await fixture(t);
 assert.equal(await inspectRepairCompletion({loc:f.loc,folder:'repair-preparation-'+f.binding.repairId,project:f.project,scope:f.options.scope,assertStopped:async()=>true,expected:f.binding}),null);
});
