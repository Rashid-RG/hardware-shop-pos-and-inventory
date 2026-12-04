import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm,lstat,unlink} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {inspectWindowsPermanentRegistration,inspectWindowsRepairRuntime,assertNativeRepairRuntime} from '../scripts/windows-repair-runtime-binding.mjs';
import {buildDigest} from '../scripts/windows-repair-build-switch.mjs';
import {recordRepairStartupAttempt,captureRepairStartupEvidence} from '../scripts/windows-repair-startup-evidence.mjs';
import {finalizeRepairRestart,inspectRepairOperationalAuthorization} from '../scripts/windows-repair-restart-closure.mjs';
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
 assert.throws(e.assertCurrent,/Managed release selection requires its dedicated recovery workflow/);
 await unlink(join(f.control,'installed-update-pending.json'));
 assert.equal(e.assertCurrent(),true);
 await writeFile(join(f.control,'handoff-pending.json'),'{}');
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
 // Observe the actual exit of a disposable child, rather than guessing
 // an invalid Windows process identifier.
 const child=spawn(process.execPath,['-e','process.exit(0)'],{stdio:'ignore',windowsHide:true});
 const pid=child.pid;
 assert.ok(pid);
 assert.deepEqual(await once(child,'exit'),[0,null]);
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

async function restartFixture(t,preparedFixture){
 const f=preparedFixture??await fixture(t),a=await f.record();
 const child=spawn(process.execPath,['-e','process.exit(0)'],{stdio:'ignore',windowsHide:true});
 const pid=child.pid;
 assert.ok(pid);
 assert.deepEqual(await once(child,'exit'),[0,null]);
 await retainProtectedSpawn({folder:f.folder,intent:a,role:a.attempt,revision:a.revision,pid,scope:f.options.scope});
 await retainRepairCompletion({state:f.loc.state,binding:f.binding,status:'candidate-verified',readiness:{digest:a.releaseDigest,pid,attemptRevision:a.revision,businessTrafficAllowed:false},scope:f.options.scope,assertStopped:async()=>true});
 const options={loc:f.loc,folder:'repair-preparation-'+f.binding.repairId,project:f.project,scope:f.options.scope,assertStopped:async()=>true,expected:a.database};
 const preparation=await prepareRepairRestart(options);
 const finalize=(overrides={})=>finalizeRepairRestart({...options,confirmation:'RESTART VERIFIED REPAIR',preparationDigest:preparation.preparationDigest,verifyBackup:async()=>true,...overrides});
 const inspect=(runtime=a.runtime)=>inspectRepairOperationalAuthorization(f.loc,{project:f.project,runtime,version:a.version,serverPath:join(f.project,'dist','server.cjs'),expected:a.database,assertProtected:async()=>true});
 return {f,a,options,preparation,finalize,inspect};
}
test('repair closure preserves exact archives and authorizes only the selected build',async t=>{
 const {f,finalize,inspect}=await restartFixture(t);
 const markerNames=['maintenance-shutdown.json','maintenance.json','repair-interrupted.json'];
 const originals=await Promise.all(markerNames.map(n=>readFile(join(f.control,n))));
 await assert.rejects(finalize({verifyBackup:async()=>false}),/backup could not be verified/);
 for(let i=0;i<markerNames.length;i++)assert.deepEqual(await readFile(join(f.control,markerNames[i])),originals[i]);
 const result=await finalize();
 assert.equal(result.status,'restart-authorized');
 assert.equal(result.operationalReady,false);
 for(let i=0;i<markerNames.length;i++){
  await assert.rejects(lstat(join(f.control,markerNames[i])),{code:'ENOENT'});
  assert.deepEqual(await readFile(join(f.folder,'restart-archived-'+markerNames[i])),originals[i]);
 }
 assert.equal((await inspect()).selectedDigest,f.binding.candidateDigest);
 assert.deepEqual(await finalize(),result);
 await writeFile(join(f.project,'dist','index.html'),'changed');
 await assert.rejects(inspect(),/selection or configuration changed/);
});
test('partial marker removal without prior durable authorization cannot reopen billing',async t=>{
 const {f,finalize,inspect}=await restartFixture(t);
 await unlink(join(f.control,'maintenance-shutdown.json'));
 await assert.rejects(finalize(),/Partial closure lacks authorization/);
 assert.ok(await readFile(join(f.control,'repair-interrupted.json')));
 assert.equal(await inspect(),null);
});
test('interrupted authorized closure resumes only with matching archived markers',async t=>{
 const {f,finalize,inspect}=await restartFixture(t);
 const original=await readFile(join(f.control,'repair-interrupted.json'));
 // Simulate interruption after closure authorization and two preceding
 // marker removals by restoring only the final original blocker.
 await finalize();
 await writeFile(join(f.control,'repair-interrupted.json'),original,{flag:'wx'});
 await assert.rejects(inspect(),/closure incomplete/);
 await finalize();
 assert.equal((await inspect()).selectedDigest,f.binding.candidateDigest);
});

async function registeredFixture(t){
 const f=await fixture(t);
 const runtime=join(f.loc.state,'runtime');
 const registration=join(f.loc.state,'runtime-registration.json');
 const identity=join(f.loc.state,'installation-identity.json');
 const sid='S-1-5-21-100-200-300-1001';
 await mkdir(runtime);
 await mkdir(join(runtime,'uploads'));
 await mkdir(join(runtime,'backups'));
 await writeFile(join(runtime,'.env.local'),'SYNTHETIC=permanent');
 const i={schema:1,kind:'windows-installation-identity-observation',installation:f.project,desktopSid:sid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false};
 await writeFile(identity,JSON.stringify(i));
 const r={schema:1,kind:'windows-fresh-runtime-registration',project:f.project,runtime,desktopSid:sid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:sha(await readFile(join(f.control,'database-binding.json'))),installationIdentityDigest:sha(await readFile(identity))};
 await assert.rejects(f.record(),/Incomplete runtime registration/);
 await writeFile(registration,JSON.stringify(r));
 const local=inspectWindowsRepairRuntime(f.loc,f.project);
 assert.equal(local.runtime,runtime);
 assert.equal(local.mode,'permanent');
 assert.equal(assertNativeRepairRuntime(local,{schema:1,kind:'windows-repair-runtime-observation',...local,activationAllowed:false}),true);
 assert.throws(()=>assertNativeRepairRuntime(local,{schema:1,kind:'windows-repair-runtime-observation',...local,runtime:f.project,activationAllowed:false}),/binding mismatch/);
 await assert.rejects(f.record(),/Registered repair plan runtime mismatch/);
 // Bind the fixture to the exact retained registered-runtime backup.
 const recoveryId='1.0.1-'+'c'.repeat(32);
 const recoveryRoot=join(f.loc.state,'update-recovery');
 await mkdir(recoveryRoot);await mkdir(join(recoveryRoot,recoveryId));
 const save=async(p,v)=>{const raw=JSON.stringify(v);await writeFile(p,raw);return sha(raw);};
 const configDigest=sha('SYNTHETIC=permanent');
 const protectedBackupDigest=await save(join(recoveryRoot,recoveryId,'protected-final-backup.json'),{schema:1,kind:'windows-protected-final-backup',runtimeBinding:local,configDigest:configDigest.toUpperCase(),backupSetVerified:true,locksObserved:true,activationAllowed:false});
 const runtimePlan={schema:1,kind:'windows-registered-repair-backup-plan',recoveryId,runtime,registrationDigest:local.registrationDigest,installationIdentityDigest:local.installationIdentityDigest,databaseBindingDigest:r.databaseBindingDigest,configurationDigest:configDigest,protectedBackupDigest,runtimeInventoryMatched:true,recoveryEvidenceMatched:true,registeredDatabaseBindingMatched:true,runtimeActivated:false,activationAllowed:false};
 const backupObservationDigest=await save(join(f.folder,'backup-observation.json'),{schema:1,kind:'windows-repair-backup-observation',recoveryId,backupEvidenceMatched:true,activationAllowed:false,runtimeBinding:runtimePlan});
 const rollbackPath=join(f.folder,'rollback-preparation.json'),planPath=join(f.folder,'activation-plan.json'),stagePath=join(f.folder,'native-staging-observation.json'),markerPath=join(f.control,'repair-interrupted.json');
 const rollback=JSON.parse(await readFile(rollbackPath,'utf8'));
 const rollbackReceiptDigest=await save(rollbackPath,{...rollback,runtimeBinding:runtimePlan});
 const plan=JSON.parse(await readFile(planPath,'utf8'));
 const planDigest=await save(planPath,{...plan,recoveryId,rollbackReceiptDigest,repairEvidenceDigests:{'backup-observation.json':backupObservationDigest},runtimeBinding:runtimePlan});
 await save(stagePath,{...JSON.parse(await readFile(stagePath,'utf8')),planDigest});
 await save(markerPath,{...JSON.parse(await readFile(markerPath,'utf8')),rollbackReceiptDigest});
 return {f,runtime,registration,r};
}
test('registered permanent runtime uses registered storage and never the installer config',async t=>{
 const {f,runtime,registration,r}=await registeredFixture(t);
 const attempt=await f.record();
 assert.equal(attempt.runtime,runtime);
 assert.equal(attempt.evidence.config,sha('SYNTHETIC=permanent'));
 const e=f.capture(attempt);
 await writeFile(join(f.project,'.env.local'),'SYNTHETIC=obsolete');
 assert.equal(e.assertCurrent(),true);
 await writeFile(join(runtime,'.env.local'),'SYNTHETIC=changed');
 assert.throws(e.assertCurrent,/mismatch/);
 await writeFile(join(runtime,'.env.local'),'SYNTHETIC=permanent');
 await writeFile(registration,JSON.stringify({...r,project:runtime}));
 assert.throws(e.assertCurrent,/registration mismatch/);
});
test('repair runtime must not infer a legacy layout from unfinished migration or managed selection',async t=>{
 const f=await fixture(t);
 assert.equal(inspectWindowsRepairRuntime(f.loc,f.project).mode,'legacy');
 const pending=join(f.loc.state,'.migration-runtime-fixture');
 await mkdir(pending);
 assert.throws(()=>inspectWindowsRepairRuntime(f.loc,f.project),/Incomplete runtime registration/);
 await rm(pending,{recursive:true});
 await writeFile(join(f.control,'installed-selected-release.json'),'{}');
 assert.throws(()=>inspectWindowsRepairRuntime(f.loc,f.project),/Managed release selection/);
});

test('permanent restart closure retains registration and authorizes only the registered runtime',async t=>{
 const {f,runtime,registration,r}=await registeredFixture(t);
 const {finalize,inspect}=await restartFixture(t,f);
 const marker=join(f.control,'repair-interrupted.json'),before=await readFile(marker);
 await writeFile(join(runtime,'.env.local'),'SYNTHETIC=changed');
 await assert.rejects(finalize(),/mismatch|changed/);
 assert.deepEqual(await readFile(marker),before);
 await writeFile(join(runtime,'.env.local'),'SYNTHETIC=permanent');
 const regBefore=await readFile(registration);
 await finalize();
 assert.equal((await inspect()).runtimeBinding.runtime,runtime);
 await assert.rejects(inspect(f.project),/Unauthorized repaired application runtime/);
 assert.deepEqual(await readFile(registration),regBefore);
 await writeFile(join(f.project,'.env.local'),'SYNTHETIC=stale-installer');
 assert.equal((await inspect()).runtimeBinding.runtime,runtime);
 await writeFile(registration,JSON.stringify({...r,project:runtime}));
 await assert.rejects(inspect(),/registration mismatch/);
});

test('native update registration remains bound to the original installation during recovery',async t=>{
 const {f}=await registeredFixture(t);
 await writeFile(join(f.control,'installed-update-pending.json'),'{}');
 assert.equal(inspectWindowsPermanentRegistration(f.loc,f.project).mode,'permanent');
 assert.throws(()=>inspectWindowsRepairRuntime(f.loc,f.project),/dedicated recovery/);
 assert.throws(()=>inspectWindowsPermanentRegistration(f.loc,f.control),/registration mismatch/);
 await writeFile(join(f.control,'database-binding.json'),'{}');
 assert.throws(()=>inspectWindowsPermanentRegistration(f.loc,f.project),/registration mismatch/);
});
