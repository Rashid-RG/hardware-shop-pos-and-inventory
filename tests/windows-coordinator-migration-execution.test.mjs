import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {migrationExecutionAccepted,assertMigrationExecutionAccepted,validateMigrationExecutionConfirmation} from '../scripts/windows-coordinator-migration-execution-policy.mjs';
const read=p=>readFileSync(new URL('../scripts/'+p,import.meta.url),'utf8');
test('migration acceptance cannot be inferred from caller approval or environment',()=>{
 assert.equal(migrationExecutionAccepted,false);
 assert.throws(assertMigrationExecutionAccepted,/acceptance is not complete/);
 assert.equal(validateMigrationExecutionConfirmation('INSTALL VERIFIED COORDINATOR MIGRATION'),true);
 assert.equal(validateMigrationExecutionConfirmation('RECOVER VERIFIED COORDINATOR MIGRATION','a'.repeat(32)),true);
 assert.throws(()=>validateMigrationExecutionConfirmation('INSTALL VERIFIED UPDATE'),/approval/);
 assert.throws(()=>validateMigrationExecutionConfirmation('RECOVER VERIFIED COORDINATOR MIGRATION','invalid'),/identifier/);
});
test('execution uses same existing orchestrator, exact migration provenance and final rehearsal',()=>{
 const s=read('windows-coordinator-migration-execution.mjs');
 assert.ok(s.indexOf('assertMigrationExecutionAccepted();')<s.indexOf('installedStartupLocations(),'));
 for(const x of ['createInstalledDatabaseHost','createInstalledReleaseHost','planProtectedMigration','composeInstalledCoordinatorHost','correctedToolkit:plan.correctedToolkit','orchestrateInstalledUpdate({loc,host','migrationBinding:plan.migrationBinding','native.prepareCompatibilityImages(previous,candidate,false)','latestRecoveryReview'])assert.ok(s.includes(x),x);
 assert.doesNotMatch(s,/Remove-Item|DROP DATABASE|unlink\(/);
});
test('both native and JavaScript execution locks remain closed',()=>{
 const h=read('windows-installed-native-host.mjs'),w=read('windows-installed-update-native.ps1');
 assert.match(h,/if\(migrationExecution!==undefined\)\{\s+assertMigrationExecutionAccepted\(\)/);
 assert.match(w,/\$executeMigration=\$false\s+if \(\$MigrationExecutionConfirmation -or \$MigrationRecoveryId\) \{[\s\S]*?throw 'Signed Windows migration execution acceptance is incomplete\.'/);
 assert.ok(w.indexOf("throw 'Signed Windows migration execution acceptance is incomplete.'")<w.indexOf('Send-NativeResult 0'));
});
