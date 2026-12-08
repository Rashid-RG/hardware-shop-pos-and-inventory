import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {prepareWindowsCloudRegistrationPair} from '../scripts/windows-cloud-registration-pair.mjs';
import {validatePreparedCloudHandoff,prepareWindowsCloudRecoveryHold,readWindowsCloudRecoveryEvidence,readArchivedWindowsCloudRecoveryEvidence} from '../scripts/windows-cloud-recovery-hold.mjs';
import {windowsCloudCandidateNames} from '../scripts/windows-cloud-candidate-stage.mjs';
const recoveryId='12345678-1234-4123-8123-123456789abc';
const names=['cloud-recovery-protected-rollback.json','cloud-recovery-maintenance-binding.json','cloud-recovery-cutover-admission.json','cloud-candidate-intent.json','cloud-candidate-created.json','cloud-candidate-verified.json','cloud-original-database-binding.json','cloud-original-runtime-registration.json','cloud-candidate-database-binding.json','cloud-candidate-runtime-registration.json'];
const fixture=()=>({schema:1,kind:'windows-cloud-prepared-candidate',recoveryId,names:windowsCloudCandidateNames(recoveryId),originalDatabaseOid:'1234',candidateDatabaseOid:'5678',systemIdentifier:'1234567890',installationDigest:'a'.repeat(64),maintenanceDigest:'A'.repeat(64)+':'+'B'.repeat(64),configDigest:'C'.repeat(64),connectionsDisabled:true,originalPreserved:true,operationalRecoveryAuthorized:false,startupAllowed:false,continuousExclusionVerified:false,evidenceDigests:Object.fromEntries(names.map(n=>[n,'a'.repeat(64)]))});
test('activation hold requires exact non-authorizing prepared candidate evidence',()=>{
 assert.equal(validatePreparedCloudHandoff(fixture(),recoveryId),true);
 for(const change of [{candidateDatabaseOid:'1234'},{candidateDatabaseOid:'0'},{candidateDatabaseOid:'4294967296'},{connectionsDisabled:false},{originalPreserved:false},{operationalRecoveryAuthorized:true},{startupAllowed:true},{continuousExclusionVerified:true},{evidenceDigests:{}},{names:{active:'postgres'}},{maintenanceDigest:'bad'}])assert.throws(()=>validatePreparedCloudHandoff({...fixture(),...change},recoveryId));
 const incomplete=fixture();delete incomplete.evidenceDigests[names[0]];
 assert.throws(()=>validatePreparedCloudHandoff(incomplete,recoveryId));
});
test('hold preparation is explicit, never overwrites or grants activation',async()=>{
 await assert.rejects(prepareWindowsCloudRecoveryHold(),/Protected Windows cloud recovery hold required/);
 const source=await readFile(new URL('../scripts/windows-cloud-recovery-hold.mjs',import.meta.url),'utf8');
 assert.match(source,/PREPARE VERIFIED CLOUD ACTIVATION HOLD/);
 assert.match(source,/open\(join\(control,'cloud-recovery-pending.json'\),'wx'/);
 assert.match(source,/await file.sync\(\)/);
 assert.doesNotMatch(source,/unlink\(|rename\(|ALTER DATABASE|DROP DATABASE/);
});
test('independent ordinary startup and maintenance paths recognize cloud recovery hold',async()=>{
 for(const name of ['scripts/start-local.ps1','scripts/windows-installed-lifecycle.ps1','scripts/installed-startup-evidence.mjs','scripts/windows-repair-runtime-binding.mjs','scripts/windows-maintenance-center.ps1','backend/maintenanceStartupGuard.ts','scripts/installed-operational-restart.mjs','scripts/windows-installed-cloud-rollback.mjs']){
  const source=await readFile(new URL('../'+name,import.meta.url),'utf8');
  assert.ok(source.includes('cloud-recovery-pending.json')||source.includes('cloud-recovery-pending\\.json'),name);
 }
 const lifecycle=await readFile(new URL('../scripts/windows-installed-lifecycle.ps1',import.meta.url),'utf8');
 assert.ok(lifecycle.split('cloud-recovery-pending.json').length>=3);
});

test('reopen exact retained activation evidence in original, intermediate and candidate registration states',async()=>{
 const state=await mkdtemp(join(tmpdir(),'ars-cloud-hold-'));
 try{
  const control=join(state,'desktop-control'),folder=join(state,'cloud-recovery-rollback',recoveryId),runtime=join(state,'runtime');
  for(const p of [control,folder,runtime])await mkdir(p,{recursive:true});
  const raw=x=>Buffer.from(JSON.stringify(x)+'\n'),digest=b=>createHash('sha256').update(b).digest('hex');
  const project=join(state,'app'),desktopSid='S-1-5-21-123';
  const installationRaw=raw({schema:1,kind:'windows-installation-identity-observation',installation:project,desktopSid,runtimeExcluded:true,applicationRemovalAllowed:false,databaseDeletionAllowed:false});
  const bindingRaw=raw({schema:1,activationAllowed:false,database:'hardware_pos_ars',databaseOid:'1234',systemIdentifier:'1234567890',volume:'ars-windows-pilot_pilot_pgdata',port:5433,project:'ars-windows-pilot',context:'desktop-linux',endpoint:'npipe:////./pipe/dockerDesktopLinuxEngine'});
  const registrationRaw=raw({schema:1,kind:'windows-fresh-runtime-registration',project,runtime,desktopSid,originalConfigurationRetained:true,activationAllowed:false,databaseBindingDigest:digest(bindingRaw),installationIdentityDigest:digest(installationRaw)});
  const pair=prepareWindowsCloudRegistrationPair({bindingRaw,registrationRaw,installationRaw,previousOid:'1234',candidateOid:'5678'});
  const maintenanceRaw=raw({schema:1,project,pid:1234,startedUtc:'123456789',requestedAt:'2026-12-01T00:00:00Z',shutdownVerified:false,activationApproved:false});
  const proofRaw=raw({...JSON.parse(maintenanceRaw),shutdownVerified:true,completedAt:'2026-12-01T00:00:01Z'});
  const configRaw=Buffer.from('DATABASE_URL=fixture\n');
  const copyId='12345678-1234-4123-8123-123456789abd',drillId='12345678-1234-4123-8123-123456789abe',stem='ars-fixture-v2-with-uploads',sourceEvidence={fixture:true},base={copyId,drillId,operationalRecoveryAuthorized:false};
  const db={database:'hardware_pos_ars',databaseOid:'1234',systemIdentifier:'1234567890'};
  const archiveDigests=Object.fromEntries(['ars-hardware_pos_ars-fixture-with-uploads.dump','ars-hardware_pos_ars-fixture-with-uploads.dump.sha256','ars-hardware_pos_ars-fixture-with-uploads-uploads.zip','ars-hardware_pos_ars-fixture-with-uploads-uploads.zip.sha256'].map((n,i)=>[n,String(i+1).repeat(64)]));
  const retained=Object.fromEntries(names.map(n=>[n,raw({fixture:true})]));
  retained['cloud-recovery-maintenance-binding.json']=raw({...base,kind:'cloud-recovery-protected-rollback-observation',stem});
  retained['cloud-recovery-cutover-admission.json']=raw({...base,kind:'windows-cloud-cutover-admission',stem,database:db,sourceEvidence,archiveDigests});
  retained['cloud-candidate-verified.json']=raw({...base,kind:'cloud-restored-candidate-observation',recoveryId,names:windowsCloudCandidateNames(recoveryId),originalDatabaseOid:'1234',database:{...db,database:windowsCloudCandidateNames(recoveryId).candidate,databaseOid:'5678'},connectionsDisabled:true,startupAllowed:false,sourceEvidence});
  Object.assign(retained,{'cloud-original-database-binding.json':pair.previous.binding,'cloud-original-runtime-registration.json':pair.previous.registration,'cloud-candidate-database-binding.json':pair.candidate.binding,'cloud-candidate-runtime-registration.json':pair.candidate.registration});
  for(const [n,b] of Object.entries(retained))await writeFile(join(folder,n),b);
  const handoff={...fixture(),copyId,drillId,stem,installationDigest:digest(installationRaw),maintenanceDigest:digest(maintenanceRaw).toUpperCase()+':'+digest(proofRaw).toUpperCase(),configDigest:digest(configRaw).toUpperCase(),evidenceDigests:Object.fromEntries(Object.entries(retained).map(([n,b])=>[n,digest(b)]))};
  const handoffRaw=raw(handoff);
  const hold={schema:1,kind:'windows-cloud-recovery-pending',phase:'prepared',recoveryId,handoffDigest:digest(handoffRaw),maintenanceDigest:handoff.maintenanceDigest,configDigest:handoff.configDigest,originalDatabaseOid:'1234',candidateDatabaseOid:'5678',systemIdentifier:'1234567890',operationalRecoveryAuthorized:false,startupAllowed:false};
  await writeFile(join(folder,'cloud-candidate-handoff.json'),handoffRaw);
  await writeFile(join(control,'cloud-recovery-pending.json'),raw(hold));
  await writeFile(join(control,'maintenance.json'),maintenanceRaw);await writeFile(join(control,'maintenance-shutdown.json'),proofRaw);
  await writeFile(join(runtime,'.env.local'),configRaw);await writeFile(join(state,'installation-identity.json'),installationRaw);
  await writeFile(join(control,'database-binding.json'),bindingRaw);await writeFile(join(state,'runtime-registration.json'),registrationRaw);
  assert.equal(readWindowsCloudRecoveryEvidence(state,recoveryId).registrationSelection,'previous');
  await writeFile(join(control,'database-binding.json'),pair.candidate.binding);
  assert.equal(readWindowsCloudRecoveryEvidence(state,recoveryId).registrationSelection,'between');
  await writeFile(join(state,'runtime-registration.json'),pair.candidate.registration);
  assert.equal(readWindowsCloudRecoveryEvidence(state,recoveryId).registrationSelection,'candidate');
  const {captureCloudStartupEvidence,matchesCloudStartupAttempt,recordCloudStartupAttempt,inspectCompletedCloudReadiness}=await import('../scripts/windows-cloud-startup-evidence.mjs');
  const {buildDigest}=await import('../scripts/windows-repair-build-switch.mjs');
  const loc={platform:'win32',state,control,runtime};
  await mkdir(join(project,'dist'),{recursive:true});
  const server=Buffer.from('fixture server');
  await writeFile(join(project,'dist','server.cjs'),server);
  await writeFile(join(project,'dist','index.html'),'<html>fixture</html>');
  const pkg=raw({version:'1.2.3'});await writeFile(join(project,'package.json'),pkg);
  const holdDigest=digest(raw(hold));
  const transfer=raw({schema:1,kind:'windows-cloud-cluster-handoff',recoveryId,holdDigest,originalDatabaseOid:'1234',candidateDatabaseOid:'5678',systemIdentifier:'1234567890',connectionsDisabled:true,originalPreserved:true,operationalRecoveryAuthorized:false,startupAllowed:false});
  await writeFile(join(folder,'cloud-cluster-handoff.json'),transfer);
  let terminalDigest=null,sequence=0;
  const journal={};
  const append=async phase=>{
   const name='cloud-cutover-'+String(++sequence).padStart(4,'0')+'.json';
   const bytes=raw({schema:1,kind:'cloud-cutover-rehearsal',sequence,previousDigest:terminalDigest,bindingDigest:holdDigest,phase,createdAt:'2026-12-09T00:00:00Z',startupAllowed:false,operationalRecoveryAuthorized:false});
   await writeFile(join(folder,name),bytes);
   journal[name]=terminalDigest=digest(bytes);
  };
  for(const phase of ['prepared','candidate-started','candidate-database','candidate-uploads','candidate-binding','candidate-verified'])await append(phase);
  const admission=raw({schema:1,kind:'windows-cloud-readiness-admission',recoveryId,direction:'candidate',holdDigest,terminalDigest,databaseOid:'5678',systemIdentifier:'1234567890',startupAllowed:false,operationalRecoveryAuthorized:false});
  const admissionFile=join(folder,'cloud-admission-'+terminalDigest+'.json');
  await writeFile(admissionFile,admission);
  const attempt={schema:1,kind:'windows-cloud-protected-startup',recoveryId,revision:'d'.repeat(64),role:'candidate',project,runtime,version:'1.2.3',releaseDigest:await buildDigest(join(project,'dist')),serverDigest:digest(server),owner:{pid:123,started:'parent'},database:{...db,databaseOid:'5678'},holdDigest,terminalDigest,evidence:{journal:{...journal},transfer:digest(transfer),admission:digest(admission),package:digest(pkg),registration:digest(pair.candidate.registration),binding:digest(pair.candidate.binding),installation:digest(installationRaw)},activationAllowed:false,businessTrafficAllowed:false,operationalReady:false};
  const attemptFile=join(folder,'cloud-startup-attempt-'+attempt.revision+'.json');
  await writeFile(attemptFile,raw(attempt));
  const captured=captureCloudStartupEvidence(loc,attempt);
  assert.equal(captured.assertCurrent(),true);
  assert.equal(await captured.verifySelectedJournal(async()=>true),true);
  await writeFile(admissionFile,raw({...JSON.parse(admission),databaseOid:'1234'}));
  assert.throws(()=>captured.assertCurrent(),/readiness admission unavailable/);
  await writeFile(admissionFile,admission);
  await assert.rejects(captured.verifySelectedJournal(async()=>false),/gate unavailable/);
  await writeFile(attemptFile,raw({...attempt,businessTrafficAllowed:true}));
  assert.throws(()=>captureCloudStartupEvidence(loc,attempt),/authorization changed/);
  await writeFile(attemptFile,raw(attempt));
  assert.throws(()=>captureCloudStartupEvidence(loc,{...attempt,serverDigest:'e'.repeat(64)}),/authorization changed/);
  const closedFile=join(folder,'cloud-admission-closed-'+terminalDigest+'.json');
  const completedArgs={recoveryId,project,revision:attempt.revision,signal:new AbortController().signal,assertProtected:async()=>true};
  await assert.rejects(inspectCompletedCloudReadiness(loc,completedArgs),/ENOENT/);
  await writeFile(closedFile,raw({closed:true}));
  assert.throws(()=>captured.assertCurrent(),/readiness admission unavailable/);
  await assert.rejects(inspectCompletedCloudReadiness(loc,completedArgs),/Closed readiness admission differs/);
  const closed=raw({...JSON.parse(admission),kind:'windows-cloud-readiness-admission-closed',intentDigest:digest(admission),connectionsDisabled:true,processesExited:true});
  await writeFile(closedFile,closed);
  const spawn=raw({schema:1,kind:'windows-cloud-protected-spawn',recoveryId,revision:attempt.revision,terminalDigest,attemptDigest:digest(raw(attempt)),releaseDigest:attempt.releaseDigest,pid:12345,activationAllowed:false,businessTrafficAllowed:false});
  const stopped=raw({schema:1,kind:'windows-cloud-protected-stopped',recoveryId,revision:attempt.revision,attemptDigest:digest(raw(attempt)),spawnDigest:digest(spawn),pid:12345,processExited:true,writerReclaimed:true,protectedReadinessVerified:true,businessTrafficAllowed:false,operationalReady:false,startupAllowed:false});
  await writeFile(join(folder,'cloud-startup-spawn-'+attempt.revision+'.json'),spawn);
  const stoppedFile=join(folder,'cloud-startup-stopped-'+attempt.revision+'.json');
  await writeFile(stoppedFile,stopped);
  const completed=await inspectCompletedCloudReadiness(loc,completedArgs);
  const {collectCloudRestartMarkers}=await import('../scripts/windows-cloud-restart-preparation.mjs');
  const markerEvidence=readWindowsCloudRecoveryEvidence(state,recoveryId);
  const markerInventory=collectCloudRestartMarkers(loc,markerEvidence);
  assert.equal(markerInventory.digests['cloud-recovery-pending.json'],holdDigest);
  assert.equal(markerInventory.raw['maintenance.json'].equals(maintenanceRaw),true);
  assert.equal(markerInventory.raw['maintenance-shutdown.json'].equals(proofRaw),true);
  assert.throws(()=>collectCloudRestartMarkers(loc,{...markerEvidence,holdDigest:'0'.repeat(64)}),/marker binding differs/);
  await writeFile(join(control,'maintenance-shutdown.json'),raw({...JSON.parse(proofRaw),completedAt:'2026-12-01T00:00:02Z'}));
  assert.throws(()=>collectCloudRestartMarkers(loc,markerEvidence),/marker binding differs/);
  await writeFile(join(control,'maintenance-shutdown.json'),proofRaw);
  assert.equal(completed.selection,'candidate');assert.equal(completed.closureDigest,digest(closed));assert.equal(completed.startupAllowed,false);
  await writeFile(stoppedFile,raw({...JSON.parse(stopped),writerReclaimed:false}));
  await assert.rejects(inspectCompletedCloudReadiness(loc,completedArgs),/stopped evidence differs/);
  await writeFile(stoppedFile,stopped);
  await assert.rejects(inspectCompletedCloudReadiness(loc,{...completedArgs,assertProtected:async()=>false}),/protection lost/);
  const {inspectCloudOperationalPreparation,retainCloudRestartAuthorization}=await import('../scripts/windows-cloud-restart-preparation.mjs');
  const {observePriorCloudOperationalRelease}=await import('../scripts/installed-operational-restart.mjs');
  const markerBytes={'maintenance-shutdown.json':proofRaw,'maintenance.json':maintenanceRaw,'cloud-recovery-pending.json':raw(hold)};
  for(const [name,bytes] of Object.entries(markerBytes))await writeFile(join(folder,'restart-archived-'+name),bytes);
  const completionRaw=raw(completed);
  await writeFile(join(folder,'cloud-completed-readiness-'+terminalDigest+'.json'),completionRaw);
  const prepared={schema:1,kind:'windows-cloud-restart-preparation',recoveryId,project,runtime,selection:'candidate',database:completed.database,version:completed.version,releaseDigest:completed.releaseDigest,serverDigest:completed.serverDigest,holdDigest,terminalDigest,completionDigest:digest(completionRaw),markers:markerInventory.digests,rollbackArchiveDigests:archiveDigests,maintenanceRetained:true,connectionsDisabled:true,protectedReadinessVerified:true,startupAllowed:false,operationalRecoveryAuthorized:false,operationalReady:false};
  const preparationFile=join(folder,'cloud-restart-preparation-'+terminalDigest+'.json');
  await writeFile(preparationFile,raw(prepared));
  const reviewArgs={project,recoveryId,signal:completedArgs.signal,assertProtected:async()=>true};
  const verified=await inspectCloudOperationalPreparation(loc,reviewArgs);
  const {inspectOperationalRelease}=await import('../scripts/installed-operational-restart.mjs');
  const {inspectCloudOperationalRestart}=await import('../scripts/windows-cloud-operational-closure.mjs');
  const authorization={schema:1,kind:'windows-cloud-restart-authorization-preparation',recoveryId,project,runtime,version:prepared.version,releaseDigest:prepared.releaseDigest,serverDigest:prepared.serverDigest,originalDatabase:db,database:prepared.database,selection:prepared.selection,holdDigest,terminalDigest,preparationDigest:digest(raw(prepared)),priorOperationalRelease:{mode:'initial-installation',receiptDigest:null,pointerDigest:null,activationAllowed:false},markers:prepared.markers,activationAllowed:false,startupAllowed:false,operationalRecoveryAuthorized:false,operationalReady:false};
  const authorizationFile=join(folder,'cloud-restart-authorization-'+terminalDigest+'.json');
  await writeFile(authorizationFile,raw(authorization));
  const restart={schema:1,kind:'windows-cloud-operational-restart',recoveryId,project,runtime,version:prepared.version,serverDigest:prepared.serverDigest,database:prepared.database,selection:prepared.selection,authorizationDigest:digest(raw(authorization)),terminalDigest,operationalReady:false};
  const restartFile=join(control,'cloud-operational-restart.json');
  await writeFile(restartFile,raw(restart));
  await writeFile(join(folder,'cloud-operational-restart.json'),raw(restart));
  await assert.rejects(inspectCloudOperationalRestart(loc,{assertProtected:async()=>true}),/closure incomplete/);
  assert.equal(verified.preparationDigest,digest(raw(prepared)));
  assert.equal(verified.startupAllowed,false);
  await assert.rejects(retainCloudRestartAuthorization(null),/Protected cloud restart authorization required/);
  const priorArgs={database:db,project,version:completed.version,serverDigest:completed.serverDigest,assertProtected:async()=>true};
  assert.equal((await observePriorCloudOperationalRelease(loc,priorArgs)).mode,'initial-installation');
  await writeFile(join(control,'installed-selected-release.json'),raw({}));
  await assert.rejects(observePriorCloudOperationalRelease(loc,priorArgs),/Incomplete previous operational release/);
  await rm(join(control,'installed-selected-release.json'));
  await writeFile(preparationFile,raw({...prepared,database:{...completed.database,databaseOid:'9999'}}));
  await assert.rejects(inspectCloudOperationalPreparation(loc,reviewArgs),/Retained restart preparation differs/);
  await writeFile(preparationFile,raw(prepared));
  // Wrong-order removal must fail, even with exact retained bytes.
  await rm(join(control,'cloud-recovery-pending.json'));
  assert.throws(()=>readArchivedWindowsCloudRecoveryEvidence(state,recoveryId),/marker removal order differs/);
  await writeFile(join(control,'cloud-recovery-pending.json'),raw(hold));
  // Correctly ordered interruption remains independently inspectable but
  // the private startup path still requires live maintenance evidence.
  for(const name of Object.keys(markerBytes)){
   await rm(join(control,name));
   const observation=await inspectCloudOperationalPreparation(loc,reviewArgs);
   assert.equal(observation.markerPresence[name],false);
   assert.equal(observation.startupAllowed,false);
   assert.throws(()=>readWindowsCloudRecoveryEvidence(state,recoveryId),/ENOENT/);
  }
  const operational=await inspectOperationalRelease(loc,async()=>true);
  assert.equal(operational.cloudRecoveryId,recoveryId);
  assert.equal(operational.database.databaseOid,'5678');
  assert.equal(operational.release.serverDigest,prepared.serverDigest);
  await assert.rejects(inspectOperationalRelease(loc,async()=>false),/protection lost/);
  await writeFile(restartFile,raw({...restart,database:db}));
  await assert.rejects(inspectOperationalRelease(loc,async()=>true),/closure incomplete/);
  await writeFile(restartFile,raw(restart));
  await writeFile(authorizationFile,raw({...authorization,operationalRecoveryAuthorized:true}));
  await assert.rejects(inspectOperationalRelease(loc,async()=>true),/authorization differs/);
  await writeFile(authorizationFile,raw(authorization));
  await rm(restartFile);
  for(const [name,bytes] of Object.entries(markerBytes))await writeFile(join(control,name),bytes);
  await writeFile(join(folder,'restart-archived-maintenance.json'),raw({tampered:true}));
  await assert.rejects(inspectCloudOperationalPreparation(loc,reviewArgs),/marker differs/);
  await writeFile(join(folder,'restart-archived-maintenance.json'),maintenanceRaw);
  for(const phase of ['rollback-started','rollback-database','rollback-uploads','rollback-binding','previous-verified'])await append(phase);
  await writeFile(join(control,'database-binding.json'),pair.previous.binding);
  await writeFile(join(state,'runtime-registration.json'),pair.previous.registration);
  assert.throws(()=>captured.assertCurrent(),/authorization changed|ENOENT/);
  await assert.rejects(recordCloudStartupAttempt(loc,{}),/Protected cloud startup attempt required/);
  // Restore the candidate registration only to continue the earlier test of
  // the deliberately impossible replacement order, not to reopen a database.
  await writeFile(join(control,'database-binding.json'),pair.candidate.binding);
  await writeFile(join(state,'runtime-registration.json'),pair.candidate.registration);
  await writeFile(join(control,'database-binding.json'),bindingRaw);
  assert.throws(()=>readWindowsCloudRecoveryEvidence(state,recoveryId),/replacement order/);
  await writeFile(join(state,'runtime-registration.json'),registrationRaw);
  await writeFile(join(folder,'cloud-candidate-created.json'),raw({changed:true}));
  assert.throws(()=>readWindowsCloudRecoveryEvidence(state,recoveryId),/Retained cloud recovery evidence changed/);
  await writeFile(join(folder,'cloud-candidate-created.json'),retained['cloud-candidate-created.json']);
  await writeFile(join(runtime,'.env.local'),Buffer.from('changed'));
  assert.throws(()=>readWindowsCloudRecoveryEvidence(state,recoveryId),/maintenance or configuration changed/);
 }finally{await rm(state,{recursive:true,force:true});}
});

test('native selection is internal, explicit, and retains the launch hold',async()=>{
 const {runWindowsCloudProtectedSelection}=await import('../scripts/windows-cloud-protected-selection.mjs');
 await assert.rejects(runWindowsCloudProtectedSelection(),/Explicit native Windows recovery selection required/);
 const source=await readFile(new URL('../scripts/windows-cloud-protected-selection.mjs',import.meta.url),'utf8');
 assert.match(source,/return native.withMutex\(async\(\)=>/);
 assert.match(source,/await native.assertMutex\(\)!==true\|\|await native.assertStopped\(\)!==true/);
 assert.match(source,/await prepareWindowsCloudRecoveryHold/);
 assert.match(source,/withMaintenanceSession\(original,names.active,session=>withMaintenanceTableFence/);
 assert.match(source,/await withInstalledCloudClusterFence\(admin,/);
 assert.match(source,/executeInstalledCloudCutover\(admin,\{state,scope,rollbackVerifiedCandidate:rollback\}\)/);
 assert.match(source,/result.operationalReady!==false/);
 assert.doesNotMatch(source,/process\.argv|unlink\(|restartAndVerify\(|ALLOW_CONNECTIONS true/);
});

test('cloud protected process recovery rejects missing spawn, live PID and changed completion',async()=>{
 const {assertPriorCloudProcessesExited,validateCloudSpawn,createWindowsCloudProcessLifecycle}=await import('../scripts/windows-cloud-process-lifecycle.mjs');
 assert.throws(()=>createWindowsCloudProcessLifecycle(),/Bound Windows cloud process lifecycle required/);
 const folder=await mkdtemp(join(tmpdir(),'ars-cloud-process-'));
 const check={folder,recoveryId,assertProtected:async()=>true,observeAbsent:async()=>true};
 const raw=x=>Buffer.from(JSON.stringify(x)+'\n'),digest=x=>createHash('sha256').update(x).digest('hex');
 const revision='a'.repeat(64),attempt={schema:1,kind:'windows-cloud-protected-startup',recoveryId,revision,terminalDigest:'b'.repeat(64),releaseDigest:'c'.repeat(64),activationAllowed:false,businessTrafficAllowed:false};
 const attemptRaw=raw(attempt),attemptDigest=digest(attemptRaw);
 const spawn={schema:1,kind:'windows-cloud-protected-spawn',recoveryId,revision,terminalDigest:attempt.terminalDigest,attemptDigest,releaseDigest:attempt.releaseDigest,pid:34567,activationAllowed:false,businessTrafficAllowed:false};
 const spawnRaw=raw(spawn),spawnDigest=digest(spawnRaw);
 const a=join(folder,'cloud-startup-attempt-'+revision+'.json'),s=join(folder,'cloud-startup-spawn-'+revision+'.json'),c=join(folder,'cloud-startup-stopped-'+revision+'.json');
 try{
  assert.equal(await assertPriorCloudProcessesExited(check),true);
  await writeFile(a,attemptRaw);
  await assert.rejects(assertPriorCloudProcessesExited(check),/Incomplete prior/);
  assert.equal(validateCloudSpawn(attempt,spawn,attemptDigest),true);
  assert.throws(()=>validateCloudSpawn(attempt,{...spawn,businessTrafficAllowed:true},attemptDigest),/evidence differs/);
  await writeFile(s,spawnRaw);
  await assert.rejects(assertPriorCloudProcessesExited({...check,observeAbsent:async()=>false}),/exit unconfirmed/);
  assert.equal(await assertPriorCloudProcessesExited(check),true);
  const completed={schema:1,kind:'windows-cloud-protected-stopped',recoveryId,revision,attemptDigest,spawnDigest,pid:spawn.pid,processExited:true,writerReclaimed:true,protectedReadinessVerified:true,businessTrafficAllowed:false,operationalReady:false,startupAllowed:false};
  await writeFile(c,raw(completed));
  assert.equal(await assertPriorCloudProcessesExited(check),true);
  await writeFile(c,raw({...completed,writerReclaimed:false}));
  await assert.rejects(assertPriorCloudProcessesExited(check),/completion differs/);
  await writeFile(c,raw(completed));
  await writeFile(s,raw({...spawn,attemptDigest:'d'.repeat(64)}));
  await assert.rejects(assertPriorCloudProcessesExited(check),/spawn evidence differs/);
 }finally{await rm(folder,{recursive:true,force:true});}
});

test('native readiness path retains admission before reopening and rolls back only after stopped protected failure',async()=>{
 const fence=await readFile(new URL('../scripts/cloud-recovery-cluster-fence.mjs',import.meta.url),'utf8');
 const coordinator=await readFile(new URL('../scripts/windows-cloud-protected-selection.mjs',import.meta.url),'utf8');
 assert.ok(fence.indexOf('await readinessHooks.before(direction)')<fence.indexOf('ALLOW_CONNECTIONS true'));
 assert.ok(fence.indexOf('await assertFenced();',fence.indexOf('// On a surviving child/session'))<fence.indexOf('await readinessHooks.after(retainedAdmission)'));
 assert.match(fence,/assertPriorCloudProcessesExited\(\{folder:record.folder/);
 assert.match(coordinator,/verifyReadiness=false/);
 assert.match(coordinator,/withInstalledUpdateProtection\(database.createClient\(\),database.expected/);
 assert.match(coordinator,/catch\(error\)\{await lifecycle.recoverFailedChild\(writer\);readinessFailed=true;return;\}/);
 assert.match(coordinator,/await lifecycle.stopAndReclaim\(writer,proof\)/);
 assert.ok(coordinator.indexOf('const tested=await verifySelected(selection.selection)')<coordinator.indexOf('rollbackVerifiedCandidate:true'));
 assert.match(coordinator,/await verifySelected\('previous'\)/);
});

test('restart preparation checks rollback archive and all four exact retained members',async()=>{
 const {verifyCloudRestartRollback,prepareCloudOperationalRestart}=await import('../scripts/windows-cloud-restart-preparation.mjs');
 await assert.rejects(prepareCloudOperationalRestart(null),/Protected installed cloud restart preparation required/);
 const folder=await mkdtemp(join(tmpdir(),'ars-restart-archive-'));
 const dump='ars-hardware_pos_ars-fixture-with-uploads.dump',zip=dump.slice(0,-5)+'-uploads.zip';
 const hash=b=>createHash('sha256').update(b).digest('hex'),files={[dump]:Buffer.from('test archive'),[zip]:Buffer.from('test uploads')};
 files[dump+'.sha256']=Buffer.from(hash(files[dump])+'  '+dump+'\n');
 files[zip+'.sha256']=Buffer.from(hash(files[zip])+'  '+zip+'\n');
 const archiveDigests=Object.fromEntries(Object.entries(files).map(([n,b])=>[n,hash(b)]));
 const signal=new AbortController().signal,check=async()=>true;
 try{
  for(const [name,bytes] of Object.entries(files))await writeFile(join(folder,name),bytes);
  assert.equal(await verifyCloudRestartRollback(folder,{archiveDigests},signal,check),true);
  await assert.rejects(verifyCloudRestartRollback(folder,{archiveDigests},signal,async()=>false),/protection lost/);
  await assert.rejects(verifyCloudRestartRollback(folder,{archiveDigests:{...archiveDigests,'extra':'a'.repeat(64)}},signal,check),/inventory/);
  // A rewritten checksum may still validate the underlying file, but it
  // must not match the earlier exact archive member inventory.
  await writeFile(join(folder,zip+'.sha256'),hash(files[zip])+'\n');
  await assert.rejects(verifyCloudRestartRollback(folder,{archiveDigests},signal,check),/Retained rollback archive differs/);
  await writeFile(join(folder,zip+'.sha256'),files[zip+'.sha256']);
  await writeFile(join(folder,dump),'changed');
  await assert.rejects(verifyCloudRestartRollback(folder,{archiveDigests},signal,check),/Checksum mismatch/);
 }finally{await rm(folder,{recursive:true,force:true});}
});

test('operational closure retains receipt, refuses unopened database and resumes ordered interruption',async()=>{
 const {closeCloudRestartMarkers,finalizeWindowsCloudOperationalRestart}=await import('../scripts/windows-cloud-operational-closure.mjs');
 await assert.rejects(finalizeWindowsCloudOperationalRestart(null),/Explicit native cloud operational restart required/);
 const state=await mkdtemp(join(tmpdir(),'ars-cloud-closure-'));
 const control=join(state,'control'),folder=join(state,'retained');
 const names=['maintenance-shutdown.json','maintenance.json','cloud-recovery-pending.json'];
 const hash=b=>createHash('sha256').update(b).digest('hex');
 try{
  await mkdir(control);await mkdir(folder);
  const markerDigests={};
  for(const n of names){
   const b=Buffer.from(n+'\n');markerDigests[n]=hash(b);
   await writeFile(join(control,n),b);await writeFile(join(folder,'restart-archived-'+n),b);
  }
  const receipt=Buffer.from('{"fixture":true}\n');
  let opened=false;
  const options={control,folder,markerDigests,receipt,assertProtected:async()=>true,assertOpened:async()=>opened};
  await assert.rejects(closeCloudRestartMarkers(options),/opening not verified/);
  for(const n of names)assert.equal(hash(await readFile(join(control,n))),markerDigests[n]);
  opened=true;
  // Interrupt just after the first marker has been removed, while the
  // global blocker remains. Both authorization copies must already exist.
  const interrupted={...options,assertProtected:async()=>{
   try{await readFile(join(control,names[0]));return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}
  }};
  await assert.rejects(closeCloudRestartMarkers(interrupted),/protection lost/);
  await assert.rejects(readFile(join(control,names[0])),/ENOENT/);
  assert.equal(hash(await readFile(join(control,names[2]))),markerDigests[names[2]]);
  await assert.rejects(closeCloudRestartMarkers({...options,receipt:Buffer.from('changed')}),/receipt differs/);
  const result=await closeCloudRestartMarkers(options);
  assert.equal(result.status,'restart-authorized');assert.equal(result.operationalReady,false);
  for(const n of names)await assert.rejects(readFile(join(control,n)),/ENOENT/);
  assert.deepEqual(await readFile(join(control,'cloud-operational-restart.json')),receipt);
  assert.deepEqual(await readFile(join(folder,'cloud-operational-restart.json')),receipt);
  assert.equal((await closeCloudRestartMarkers(options)).status,'restart-authorized');
 }finally{await rm(state,{recursive:true,force:true});}
});

test('native recovery invokes normal launcher only after verified closure and checks actual business readiness',async()=>{
 const source=await readFile(new URL('../scripts/windows-cloud-protected-selection.mjs',import.meta.url),'utf8');
 const native=await readFile(new URL('../scripts/windows-installed-update-native.ps1',import.meta.url),'utf8');
 const launcher=await readFile(new URL('../scripts/start-local.ps1',import.meta.url),'utf8');
 assert.match(source,/operationalConfirmation==='REOPEN VERIFIED CLOUD RECOVERY'/);
 assert.ok(source.indexOf('await finalizeWindowsCloudOperationalRestart(admin,')<source.indexOf('await native.restartCloudAndVerify('));
 assert.match(source,/await inspectOperationalRelease\(loc,assertNativeMutex\)/);
 assert.match(source,/return await finish\(result.readiness.restartAuthorization.authorizationDigest\)/);
 assert.match(native,/'restart-cloud'/);
 assert.match(native,/verify-installed-release-readiness.mjs.*--business/);
 assert.match(launcher,/cloud-operational-restart.json/);
});
