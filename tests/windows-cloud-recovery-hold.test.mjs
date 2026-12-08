import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validatePreparedCloudHandoff,prepareWindowsCloudRecoveryHold} from '../scripts/windows-cloud-recovery-hold.mjs';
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
