import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {observeMigrationHost} from '../scripts/windows-coordinator-migration-host-review.mjs';
const src=readFileSync(new URL('../scripts/windows-coordinator-migration-host-review.mjs',import.meta.url),'utf8');
test('migration host review rejects unsupported scope before native work',async()=>{
 let touched=false;
 const native={withMutex(){touched=true;}};
 for(const f of [{loc:{platform:'linux'},original:'C:\\original',version:'1.0.15'},{loc:{platform:'win32'},original:'relative',version:'1.0.15'},{loc:{platform:'win32'},original:process.cwd(),version:'1.0.14'}])await assert.rejects(observeMigrationHost({...f,native,readiness:()=>true}),/Exact Windows/);
 assert.equal(touched,false);
});
test('host review retains existing preflight, release and database gates and cannot activate',()=>{
 assert.match(src,/native\.withMutex/);
 assert.equal((src.match(/await verifyBinding\(\)/g)||[]).length,2);
 assert.equal((src.match(/await assertFreshCoordinatorPreflight\(loc\)/g)||[]).length,2);
 assert.match(src,/native\.prepareCompatibilityImages\(previous,candidate,false\)/);
 assert.match(src,/createInstalledReleaseHost/);
 assert.match(src,/executionAllowed:false,migrationAllowed:false,activationAllowed:false/);
 assert.doesNotMatch(src,/orchestrateInstalledUpdate|ensureMaintenanceShutdown|restartAndVerify|prepareInstalledStartupHold/);
});
