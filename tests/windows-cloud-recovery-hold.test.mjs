import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {prepareWindowsCloudRegistrationPair} from '../scripts/windows-cloud-registration-pair.mjs';
import {validatePreparedCloudHandoff,prepareWindowsCloudRecoveryHold,readWindowsCloudRecoveryEvidence} from '../scripts/windows-cloud-recovery-hold.mjs';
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
  const retained=Object.fromEntries(names.map(n=>[n,raw({fixture:true})]));
  retained['cloud-recovery-maintenance-binding.json']=raw({...base,kind:'cloud-recovery-protected-rollback-observation',stem});
  retained['cloud-recovery-cutover-admission.json']=raw({...base,kind:'windows-cloud-cutover-admission',stem,database:db,sourceEvidence});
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
