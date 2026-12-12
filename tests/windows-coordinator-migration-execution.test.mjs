import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {migrationExecutionAccepted,assertMigrationExecutionAccepted,assertScopedMigrationAcceptance,matchesScopedAcceptance,validateMigrationExecutionConfirmation} from '../scripts/windows-coordinator-migration-execution-policy.mjs';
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
 assert.match(h,/if\(migrationExecution!==undefined\)\{\s+if\(acceptanceOnly!==true\)assertMigrationExecutionAccepted\(\)/);
 assert.match(w,/\$executeMigration=\$false\s+if \(\$MigrationExecutionConfirmation -or \$MigrationRecoveryId\) \{[\s\S]*?throw 'Signed Windows migration execution acceptance is incomplete\.'/);
 assert.ok(w.indexOf("throw 'Signed Windows migration execution acceptance is incomplete.'")<w.indexOf('Send-NativeResult 0'));
});

test('native authorization is source controlled and recovery is bound before the handshake',()=>{
 const w=read('windows-installed-update-native.ps1');
 assert.match(w,/\$migrationExecutionAccepted=\$false/);
 assert.match(w,/if \(-not \$migrationExecutionAccepted -and -not \$MigrationAcceptanceOnly\) \{throw 'Signed Windows migration execution acceptance is incomplete\.'/);
 assert.ok(w.indexOf("if (-not $MigrationReviewOnly)")<w.indexOf('$executeMigration=$true'));
 for(const x of ["'INSTALL VERIFIED COORDINATOR MIGRATION'","'RECOVER VERIFIED COORDINATOR MIGRATION'","$saved.id -cne $MigrationRecoveryId","$hold.id -cne $MigrationRecoveryId","$binding.candidateArchiveDigest -cne $manifest.sha256","$binding.sourceCommit -cne $manifest.commit","$binding.payloadDigest -cne $executorDigest.ToLowerInvariant()"])assert.ok(w.indexOf(x)>=0&&w.indexOf(x)<w.indexOf('Send-NativeResult 0'),x);
});
test('actual Windows native entry rejects approval and environment overrides before handshake',{skip:process.platform!=='win32'},()=>{
 const script=fileURLToPath(new URL('../scripts/windows-installed-update-native.ps1',import.meta.url));
 const ps=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 for(const args of [
  ['-MigrationExecutionConfirmation','INSTALL VERIFIED COORDINATOR MIGRATION'],
  ['-MigrationReviewOnly','-MigrationExecutionConfirmation','RECOVER VERIFIED COORDINATOR MIGRATION','-MigrationRecoveryId','a'.repeat(32)],
  ['-MigrationRecoveryId','a'.repeat(32)]
 ]){
  const r=spawnSync(ps,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-SessionToken','a'.repeat(64),...args],{input:'',encoding:'utf8',timeout:15000,windowsHide:true,env:{...process.env,ARS_MIGRATION_ACCEPTED:'true',migrationExecutionAccepted:'true'}});
  assert.ifError(r.error);
  assert.notEqual(r.status,0);
  assert.match(r.stderr,/Signed Windows migration execution acceptance is incomplete/);
  assert.equal(r.stdout.trim(),'');
 }
});

test('scoped acceptance rejects arbitrary installation evidence and keeps production disabled',()=>{
 assert.equal(migrationExecutionAccepted,false);
 assert.throws(assertMigrationExecutionAccepted,/acceptance is not complete/);
 for(const v of ['1.0.15','1.0.16','1.0.17','1.0.18','1.0.19']){
  assert.equal(matchesScopedAcceptance(v,'a'.repeat(64),'b'.repeat(64)),false);
  assert.equal(matchesScopedAcceptance(v,undefined,undefined),false);
 }
 assert.throws(()=>assertScopedMigrationAcceptance({}),/Scoped Windows acceptance installation required/);
 const js=read('windows-coordinator-migration-execution.mjs'),host=read('windows-installed-native-host.mjs'),ps=read('windows-installed-update-native.ps1');
 assert.match(js,/if\(acceptanceOnly!==true\)assertMigrationExecutionAccepted\(\)/);
 assert.match(host,/else assertScopedMigrationAcceptance/);
 assert.ok(ps.indexOf('if ($MigrationAcceptanceOnly) {Assert-ScopedMigrationAcceptance}')<ps.indexOf('Send-NativeResult 0'));
 assert.equal(ps.split('if ($MigrationAcceptanceOnly) {Assert-ScopedMigrationAcceptance}').length-1,3);
});
