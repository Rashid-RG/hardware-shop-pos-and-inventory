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
