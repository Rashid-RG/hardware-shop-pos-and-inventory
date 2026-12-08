import test from 'node:test';
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {readFile} from 'node:fs/promises';
import {assertCloudRollbackLocation} from '../scripts/windows-installed-cloud-rollback.mjs';
const state=resolve(tmpdir(),'ars-cloud-fixture');
const id='12345678-1234-4123-8123-123456789abc';
test('cloud rollback storage is restricted to a generated folder in managed state',()=>{
 assert.doesNotThrow(()=>assertCloudRollbackLocation(state,join(state,'cloud-recovery-rollback',id)));
 for(const path of [join(state,id),join(state,'cloud-recovery-rollback','invalid'),join(state,'cloud-recovery-rollback',id,'nested'),join(state,'other',id),'relative'])assert.throws(()=>assertCloudRollbackLocation(state,path));
});
test('Windows wrapper retains original maintenance mutex and requires stopped lifecycle',async()=>{
 const wrapper=await readFile(new URL('../scripts/prepare-windows-cloud-rollback.ps1',import.meta.url),'utf8');
 assert.match(wrapper,/ARSDistributorPOSLauncher/);
 assert.match(wrapper,/Assert-ArsPreActivationCancellation/);
 assert.ok(wrapper.indexOf('WaitOne(0)')<wrapper.indexOf('windows-installed-cloud-rollback.mjs'));
 assert.ok(wrapper.indexOf('Assert-ArsPreActivationCancellation')<wrapper.indexOf('windows-installed-cloud-rollback.mjs'));
 assert.doesNotMatch(wrapper,/Stop-Process|Remove-Item|Start-ArsInstalledLifecycle/);
});

test('candidate staging is opt-in and stays within the original protected maintenance scope',async()=>{
 const source=await readFile(new URL('../scripts/windows-installed-cloud-rollback.mjs',import.meta.url),'utf8');
 const wrapper=await readFile(new URL('../scripts/prepare-windows-cloud-rollback.ps1',import.meta.url),'utf8');
 assert.match(source,/stageCandidate=false/);
 assert.match(source,/const candidate=stageCandidate\?await stageWindowsCloudCandidate\(scope,/);
 assert.ok(source.indexOf('const candidate=stageCandidate?')>source.indexOf('await prepareProtectedCloudRollback('));
 assert.ok(source.indexOf('const candidate=stageCandidate?')<source.indexOf('const admission=await observeWindowsCloudCutoverAdmission('));
 assert.match(source,/if\(!candidate\)return Object.freeze/);
 assert.match(wrapper,/STAGE VERIFIED CLOUD CANDIDATE/);
 assert.match(wrapper,/if \(\$stageCandidate\) \{\$arguments\+= 'stage-verified-candidate';if \(\$RequestId\) \{\$arguments\+=\$RequestId;\$arguments\+=\$RequestDigest\}\}/);
 assert.match(wrapper,/if \(\$RequestId -and \(-not \$stageCandidate -or \$RequestId -cnotmatch \$uuid\)\) \{throw/);
 assert.ok(wrapper.indexOf('Invalid protected maintenance request.')<wrapper.indexOf('WaitOne(0)'));
 assert.match(wrapper,/\$prepared\.maintenanceRequestId -cne \$RequestId -or \$prepared\.maintenanceRequestDigest -cnotmatch/);
 assert.match(source,/request\.requestDigest!==requestDigest/);
 assert.ok(source.indexOf('request.requestDigest!==requestDigest')<source.indexOf('await claimCloudMaintenanceRequest'));
 assert.match(wrapper,/\$prepared\.maintenanceRequestDigest -cne \$RequestDigest/);
 assert.ok(wrapper.indexOf('WaitOne(0)')<wrapper.indexOf('@arguments)'));
 assert.match(wrapper,/\$prepared\.operationalRecoveryAuthorized -ne \$false/);
});
test('prepared handoff retains both registration pairs without replacing installed registration',async()=>{
 const source=await readFile(new URL('../scripts/windows-installed-cloud-rollback.mjs',import.meta.url),'utf8');
 for(const name of ['cloud-original-database-binding.json','cloud-original-runtime-registration.json','cloud-candidate-database-binding.json','cloud-candidate-runtime-registration.json'])assert.ok(source.includes(name));
 assert.match(source,/prepareWindowsCloudRegistrationPair\(\{bindingRaw:original.binding,registrationRaw:original.registration,installationRaw:original.installation/);
 assert.match(source,/!readBoundFile\(p,65536\).equals\(original\[k\]\)/);
 assert.match(source,/evidenceDigests\[name\]!==digest\(raw\)/);
 assert.match(source,/open\(join\(destination,'cloud-candidate-handoff.json'\),'wx'/);
 assert.match(source,/originalPreserved:true,operationalRecoveryAuthorized:false,startupAllowed:false,continuousExclusionVerified:false/);
 assert.doesNotMatch(source,/rename\(|unlink\(|DROP DATABASE|ALTER DATABASE/);
});
