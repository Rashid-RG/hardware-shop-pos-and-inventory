import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const launcher = readFileSync(new URL('../scripts/start-local.ps1', import.meta.url), 'utf8');
const config = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const docker = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');

test('Windows launcher never kills unrelated processes on occupied port 3000', () => {
  assert.match(launcher, /Port 3000 is already in use/);
  assert.doesNotMatch(launcher, /Stop-Process\s+-Id\s+\$portProcess/);
  assert.doesNotMatch(launcher, /Stop-Process\s+-Id\s+\$portProcess\s+-Force/);
});
test('Windows sample configuration uses mapped PostgreSQL host port', () => {
  assert.match(config, /127\.0\.0\.1:5433\/hardware_pos/);
  assert.match(docker, /5433:5432/);
});
test('Windows startup validates a strong session secret and PostgreSQL without demo role passwords', () => {
  assert.match(launcher, /\$jwtValue\.Length -lt 32/);
  assert.match(launcher, /Test-PostgresAuth \$dbUrl/);
  assert.doesNotMatch(launcher, /\$requiredPasswords = @\('ADMIN_PASSWORD'/);
  assert.doesNotMatch(launcher, /Configure a unique password/);
  assert.match(launcher, /Employee credentials are managed in PostgreSQL/);
});
test('Windows startup avoids launching Docker for unreachable remote PostgreSQL', () => {
  assert.match(launcher, /Configured remote PostgreSQL is not reachable/);
  assert.match(launcher, /Database connection verified/);
});

test('Windows desktop starts prepared production build on loopback, not dev server', () => {
  assert.match(launcher, /Test-Path 'dist\/server\.cjs' -PathType Leaf/);
  assert.match(launcher, /Test-Path 'dist\/index\.html' -PathType Leaf/);
  assert.match(launcher, /\$env:NODE_ENV = 'production'/);
  assert.match(launcher, /\$env:ARS_LISTEN_HOST = '127\.0\.0\.1'/);
  assert.match(launcher, /-ArgumentList 'dist\/server\.cjs'/);
  assert.doesNotMatch(launcher, /-ArgumentList '[^']*npm run dev/);
});

test('Windows fresh setup refuses existing configuration and does not initialize a database',()=>{
 const setup=readFileSync(new URL('../scripts/setup-windows.ps1',import.meta.url),'utf8');
 assert.match(setup,/Existing configuration detected/);
 assert.match(setup,/An existing build was found/);
 assert.match(setup,/npm\.cmd run build/);
 assert.match(setup,/CreateShortcut/);
 assert.doesNotMatch(setup,/docker compose (up|down)|Remove-Item|Copy-Item/);
});

test('Windows autostart requires consent and protects other installation shortcuts',()=>{
 const s=readFileSync(new URL('../scripts/configure-windows-startup.ps1',import.meta.url),'utf8');
 assert.match(s,/GetFolderPath\('Startup'\)/);
 assert.match(s,/A different startup shortcut already exists/);
 assert.match(s,/\$answer -ne 'Yes'/);
 assert.match(s,/Remove-Item -LiteralPath \$path/);
 assert.doesNotMatch(s,/Register-ScheduledTask|docker compose|Set-Content/);
});

test('Windows shutdown entry points refuse indiscriminate process or database termination',()=>{
 const stop=readFileSync(new URL('../scripts/stop-local.ps1',import.meta.url),'utf8');
 const bat=readFileSync(new URL('../Stop-Hardware-POS.bat',import.meta.url),'utf8');
 const vbs=readFileSync(new URL('../Stop-Hardware-POS.vbs',import.meta.url),'utf8');
 assert.match(stop,/Port 3000 is still listening/);
 assert.match(stop,/PostgreSQL was left running/);
 assert.match(stop,/ARSDistributorPOSLauncher/);
 for(const source of [stop,bat,vbs])assert.doesNotMatch(source,/taskkill|Stop-Process|docker compose (down|stop)/i);
 assert.match(bat,/scripts\/stop-local\.ps1/);
 assert.match(vbs,/scripts\/stop-local\.ps1 -DesktopLaunch/);
});

test('Windows release inspection verifies independent trust and archive checksum without installation',()=>{
 const s=readFileSync(new URL('../scripts/inspect-windows-release.ps1',import.meta.url),'utf8');
 assert.match(s,/release-signing-public\.pem/);
 assert.match(s,/Assert-ArsDetachedSignature \$m \$sig \$trust/);
 assert.ok(s.indexOf('Assert-ArsDetachedSignature $m $sig $trust')<s.indexOf('$data = Get-Content'));
 assert.doesNotMatch(s,/Get-Command openssl/);
 assert.match(s,/Get-FileHash/);
 assert.match(s,/platform -cne 'windows'/);
 assert.match(s,/Release archive checksum mismatch/);
 assert.doesNotMatch(s,/Expand-Archive|npm\.cmd|docker compose|Invoke-Expression/);
});

test('Windows staging rejects unsafe ZIP members and publishes only to a new release directory',()=>{
 const s=readFileSync(new URL('../scripts/expand-windows-release.ps1',import.meta.url),'utf8');
 assert.match(s,/Unsafe or prohibited release path/);
 assert.match(s,/OrdinalIgnoreCase/);
 assert.match(s,/Duplicate release path/);
 assert.match(s,/Archive expanded beyond declared size/);
 assert.match(s,/FileMode\]::CreateNew/);
 const inspector=readFileSync(new URL('../scripts/inspect-windows-release.ps1',import.meta.url),'utf8');
 assert.match(inspector,/\[IO.Directory\]::Move\(\$pending,\$target\)/);
 assert.match(inspector,/No build, database connection or installation/);
 assert.ok(inspector.indexOf('Package version does not match the signed release manifest')>=0);
 assert.ok(inspector.indexOf('Package version does not match the signed release manifest')<inspector.indexOf('[IO.Directory]::Move'));
});

test('Windows staged source revalidation uses signed original archive',()=>{
 const s=readFileSync(new URL('../scripts/verify-windows-staged-release.ps1',import.meta.url),'utf8');
 assert.match(s,/Assert-ArsDetachedSignature \$manifest \$signature \$trust/);
 assert.ok(s.indexOf('Assert-ArsDetachedSignature $manifest $signature $trust')<s.indexOf('Expand-ArsRelease $archive $clean'));
 assert.doesNotMatch(s,/Get-Command openssl/);
 assert.match(s,/Staged source file count mismatch/);
 assert.match(s,/ReparsePoint/);
 assert.match(s,/Staged source mismatch/);
 assert.doesNotMatch(s,/docker compose/);
});

test('Windows preparation compiles freshly verified source with a restricted process environment',()=>{
 const s=readFileSync(new URL('../scripts/verify-windows-staged-release.ps1',import.meta.url),'utf8');
 assert.match(s,/Copy-Item -LiteralPath \$clean -Destination \$pending/);
 assert.match(s,/\$answer -cne 'PREPARE'/);
 assert.match(s,/ci --include=dev --ignore-scripts/);
 assert.match(s,/NPM_CONFIG_USERCONFIG/);
 assert.match(s,/--check dist\/server\.cjs/);
 assert.match(s,/prepared-releases/);
 assert.doesNotMatch(s,/docker compose|Start-Process.*server\.cjs/);
});

test('Windows preflight backup is retained independently and never authorizes activation',()=>{
 const s=readFileSync(new URL('../scripts/prepare-windows-update-backup.ps1',import.meta.url),'utf8');
 assert.match(s,/Assert-ArsPreparedFingerprint/);
 assert.match(s,/backup-local-postgres\.ps1/);
 assert.match(s,/verify-backup\.mjs/);
 assert.match(s,/activationApproved=\$false/);
 assert.match(s,/restoreTestPassed=\$false/);
 assert.match(s,/quiesced=\$false/);
 assert.doesNotMatch(s,/docker compose|Remove-Item|Stop-Process/);
});

test('Windows update rehearsal uses unique isolated restore database and records no activation approval',()=>{
 const s=readFileSync(new URL('../scripts/rehearse-windows-update-restore.ps1',import.meta.url),'utf8');
 assert.match(s,/ars_restore_test_/);
 assert.match(s,/restore-local-postgres-test\.ps1/);
 assert.match(s,/Archive changed during restore rehearsal/);
 assert.match(s,/compatibilityTestPassed=\$false/);
 assert.match(s,/activationApproved=\$false/);
 assert.match(s,/FileMode\]::CreateNew/);
 assert.doesNotMatch(s,/DROP DATABASE|docker compose|Stop-Process/);
});

test('Windows offline rehearsal uses disconnected disposable PostgreSQL without host port or production mounts',()=>{
 const s=readFileSync(new URL('../scripts/rehearse-windows-update-container.ps1',import.meta.url),'utf8');
 assert.match(s,/'--network','none'/);
 assert.match(s,/'--pull=never'/);
 assert.match(s,/'--tmpfs'/);
 assert.match(s,/compatibilityTestPassed=\$false/);
 assert.match(s,/activationApproved=\$false/);
 assert.doesNotMatch(s,/'--publish'|docker compose/);
});

test('Windows candidate readiness requires pinned Linux dependencies and disconnected test network',()=>{
 const s=readFileSync(new URL('../scripts/rehearse-windows-update-container.ps1',import.meta.url),'utf8');
 assert.match(s,/Dependency image identity mismatch/);
 assert.match(s,/ars-lock-sha256/);
 assert.match(s,/'--network',\('container:'\+\$name\)/);
 assert.match(s,/target=\/app\/dist,readonly/);
 assert.match(s,/candidateStartupPassed=\$startupPassed/);
 assert.match(s,/compatibilityTestPassed=\$false/);
});

test('Windows candidate startup preserves existing table projections and row fingerprints',()=>{
 const s=readFileSync(new URL('../scripts/rehearse-windows-update-container.ps1',import.meta.url),'utf8');
 assert.equal((s.match(/\$evidence=\[ordered\]/g)||[]).length,1);
 assert.match(s,/Get-TestSchema/);
 assert.match(s,/Get-TestRowFingerprints/);
 assert.match(s,/set -o pipefail/);
 assert.match(s,/Historical records changed during startup/);
 assert.match(s,/historicalRowsCompared=\$historicalRowsCompared/);
 assert.match(s,/activationApproved=\$false/);
});

test('Windows candidate executes the trusted authenticated read probe only inside disposable containers',()=>{
 const s=readFileSync(new URL('../scripts/rehearse-windows-update-container.ps1',import.meta.url),'utf8');
 assert.match(s,/@example\.invalid/);
 assert.match(s,/compatibility-api-probe\.mjs/);
 assert.match(s,/DELETE FROM auth_sessions WHERE user_id=/);
 assert.match(s,/authenticatedReadsPassed=\$authenticatedReadsPassed/);
 assert.match(s,/activationApproved=\$false/);
 assert.ok(s.indexOf('INSERT INTO users')<s.indexOf('$historicalBefore='));
});

test('Windows candidate transaction probe runs after preservation comparison and only with disposable write opt-in',()=>{
 const s=readFileSync(new URL('../scripts/rehearse-windows-update-container.ps1',import.meta.url),'utf8');
 const probe=readFileSync(new URL('../scripts/mint/compatibility-write-probe.mjs',import.meta.url),'utf8');
 assert.ok(s.indexOf('$historicalRowsCompared=$true')<s.indexOf('mint/compatibility-write-probe.mjs'));
 assert.match(s,/ARS_TEST_ALLOW_WRITES=isolated-disposable/);
 assert.match(s,/authenticatedWritesPassed=\$authenticatedWritesPassed/);
 assert.match(s,/activationApproved=\$false/);
 assert.match(probe,/createRequire\('\/app\/package\.json'\)/);
 assert.match(probe,/assert\.equal\(url\.pathname,'\/ars_update_test'\)/);
});

test('Windows rollback rehearsal tests prior executable against candidate-modified disposable database',()=>{
 const s=readFileSync(new URL('../scripts/rehearse-windows-update-container.ps1',import.meta.url),'utf8');
 assert.ok(s.indexOf('$authenticatedWritesPassed=$true')<s.indexOf('$rollbackBefore='));
 assert.match(s,/Previous dependency lockfile mismatch/);
 assert.match(s,/Previous version changed historical records/);
 assert.match(s,/backwardWritesPassed=\$backwardWritesPassed/);
 assert.match(s,/activationApproved=\$false/);
 assert.match(s,/target=\/app\/dist,readonly/);
});

test('server shutdown refuses new requests and does not force exit on warning timeout',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const shutdown=s.slice(s.indexOf('  const shutdown = (signal: string, incidentDigest?: string) => {'),s.indexOf("process.on('unhandledRejection'"));
 assert.match(s,/if \(!shutdownRequested\) return next\(\)/);
 assert.match(s,/status: 'maintenance'/);
 assert.match(shutdown,/if \(shutdownRequested\) return/);
 assert.match(shutdown,/await writeQueue/);
 assert.match(shutdown,/server\.closeIdleConnections/);
 const warning=shutdown.slice(shutdown.indexOf('const warning = setTimeout'),shutdown.indexOf('server.close(async'));
 assert.match(warning,/SHUTDOWN_WARNING_MS/);
 assert.doesNotMatch(warning,/process\.exit|process\.exitCode|Forcing exit/);
 assert.doesNotMatch(shutdown,/Forcing exit/);
 const failedCheckpoint=shutdown.match(/if\(desktopCheckpoint&&!desktopCheckpoint.finishShutdown\(databaseWriteHealthy&&!interruptedWriteRequiresReview\)\)\{[\s\S]*?process\.exit\(1\);\s*\}/);
 assert.ok(failedCheckpoint,'unverified durable shutdown must not report success');
 assert.ok(shutdown.indexOf('await pool.end();')<shutdown.indexOf('await releaseSingleWriterLease();')&&shutdown.indexOf('await releaseSingleWriterLease();')<failedCheckpoint.index);
 assert.doesNotMatch(shutdown.replace(failedCheckpoint[0],''),/process\.exit\(1\)/);
 assert.match(shutdown,/process\.on\('SIGTERM'/);
});

test('interrupted admitted writes fail closed and block successful maintenance handoff',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 const queue=s.slice(s.indexOf('let writeQueue:'),s.indexOf('// --- API Implementation ---'));
 const shutdown=s.slice(s.indexOf('  const shutdown = (signal: string, incidentDigest?: string) => {'),s.indexOf("process.on('unhandledRejection'"));
 const abandoned=queue.indexOf('if (res.destroyed || res.writableEnded) return release()');
 assert.ok(abandoned>=0&&abandoned<queue.indexOf("res.once('close'"));
 assert.match(queue,/if \(res\.writableFinished \|\| mutationAdmission\.neverAdmitted\(res\)\) return release\(\);\s+mutationAdmission\.onInterruptedResponse\(res,\(confirmed:boolean\)=>\{\s+if\(confirmed\)return release\(\);\s+interruptedWriteRequiresReview = true;\s+databaseWriteHealthy = false;\s+try \{ recordWriterLoss\(runtimePaths\.root, 'interrupted-write'\)/);
 assert.match(queue,/interruptedWriteRequiresReview = true/);
 assert.match(queue,/databaseWriteHealthy = false/);
 assert.ok(shutdown.includes('if (interruptedWriteRequiresReview)'));
 assert.ok(shutdown.indexOf('if (interruptedWriteRequiresReview)')<shutdown.indexOf('await releaseSingleWriterLease()'));
 assert.match(shutdown,/Shutdown blocked: an interrupted write/);
});

test('Windows desktop control channel is opt-in, loopback-bound and secret authenticated',()=>{
 const s=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
 assert.match(s,/ARS_DESKTOP_SHUTDOWN_PIPE/);
 assert.match(s,/ARS_DESKTOP_SHUTDOWN_SECRET/);
 assert.match(s,/timingSafeEqual\(Buffer\.from\(token\)/);
 assert.match(s,/REVIEW_REQUIRED/);
 assert.match(s,/shutdown\('Desktop maintenance'\)/);
});

test('Windows managed desktop shutdown uses DPAPI, process identity and bounded graceful wait',()=>{
 const stop=readFileSync(new URL('../scripts/stop-local.ps1',import.meta.url),'utf8');
 assert.match(launcher,/ConvertFrom-SecureString/);
 assert.match(launcher,/FileMode\]::CreateNew/);
 assert.match(stop,/StartTime\.ToUniversalTime\(\)\.Ticks/);
 assert.match(stop,/NamedPipeClientStream/);
 assert.match(stop,/WaitForExit\(120000\)/);
 assert.match(stop,/ExitCode -ne 0/);
 assert.match(stop,/SHUTDOWN_REQUESTED/);
});

test('retained Windows maintenance marker blocks launcher restart and precedes shutdown request',()=>{
 const stop=readFileSync(new URL('../scripts/stop-local.ps1',import.meta.url),'utf8');
 assert.match(launcher,/maintenance\.json/);
 assert.ok(launcher.indexOf('if (Test-Path -LiteralPath $maintenancePath)')<launcher.indexOf("if (-not (Test-Path '.env.local'))"));
 assert.ok(stop.indexOf("'maintenance.json'")<stop.indexOf('$pipe.Connect(3000)'));
 assert.ok(stop.indexOf('$process.WaitForExit(120000)')<stop.indexOf("$verifiedPath=Join-Path"));
 assert.match(stop,/activationApproved=\$false/);
});

test('Windows final backup requires matching shutdown evidence, holds launcher mutex and does not approve activation',()=>{
 const s=readFileSync(new URL('../scripts/prepare-windows-final-backup.ps1',import.meta.url),'utf8');
 assert.match(s,/maintenance-shutdown\.json/);
 assert.match(s,/Matching verified maintenance shutdown evidence required/);
 assert.match(s,/ARSDistributorPOSLauncher/);
 assert.ok(s.indexOf('windows-locked-maintenance-backup.mjs')>s.indexOf('$maintenanceDigest=Assert-Maintenance'));
 const wrapper=readFileSync(new URL('../scripts/windows-locked-maintenance-backup.mjs',import.meta.url),'utf8');
 assert.match(wrapper,/withMaintenanceSession\(client,config\.database,session=>withMaintenanceTableFence\(client,session,/);
 assert.match(wrapper,/await runVerifiedInstalledWindowsBackup\(client,scope,\{root,destination\}\)/);
 const worker=readFileSync(new URL('../scripts/windows-maintenance-backup-worker.ps1',import.meta.url),'utf8');
 assert.match(worker,/backup-local-postgres\.ps1/);
 assert.match(worker,/-PreserveExistingArchives/);
 assert.match(s,/Maintenance evidence changed during backup/);
 assert.match(s,/externalWritersExcluded=\$false/);
 assert.match(s,/quiesced=\$false/);
 assert.match(s,/activationApproved=\$false/);
});

test('Windows maintenance cancellation archives evidence before removing restart block and never restores database',()=>{
 const s=readFileSync(new URL('../scripts/cancel-windows-maintenance.ps1',import.meta.url),'utf8');
 assert.match(s,/Matching verified pre-activation shutdown required/);
 assert.match(s,/activation\.json/);
 assert.match(s,/ARSDistributorPOSLauncher/);
 assert.match(s,/CANCEL MAINTENANCE/);
 assert.ok(s.indexOf('Maintenance evidence archive verification failed')<s.indexOf('Remove-Item -LiteralPath $marker'));
 assert.ok(s.indexOf('Remove-Item -LiteralPath $proof')<s.indexOf('Remove-Item -LiteralPath $marker'));
 assert.doesNotMatch(s,/pg_restore|docker compose|Start-Process|Stop-Process/);
});

test('Windows final backup observes database activity before and after backup without forcibly excluding clients',()=>{
 const s=readFileSync(new URL('../scripts/prepare-windows-final-backup.ps1',import.meta.url),'utf8');
 const probe=readFileSync(new URL('../scripts/windows-final-backup-observation.mjs',import.meta.url),'utf8');
 assert.match(probe,/pg_stat_activity/);
 assert.match(probe,/pg_prepared_xacts/);
 assert.match(probe,/rolsuper/);
 assert.match(s,/windows-final-backup-observation\.mjs/);
 assert.equal((s.match(/^\s+\$database(?:Before|After)=Assert-NoObservedDatabaseClients$/gm)||[]).length,2);
 assert.ok(s.indexOf('$databaseBefore=Assert-NoObservedDatabaseClients')<s.indexOf('--expected-cluster'));
 assert.ok(s.indexOf('--expected-cluster')<s.indexOf('$databaseAfter=Assert-NoObservedDatabaseClients'));
 assert.match(s,/databaseActivityChecksPassed=\$true/);
 assert.match(s,/externalWritersExcluded=\$false/);
 assert.doesNotMatch(s+probe,/pg_terminate_backend|ALTER ROLE|REVOKE CONNECT/);
});

test('Windows switch preflight binds final backup to maintenance and rollback rehearsal without activation',()=>{
 const s=readFileSync(new URL('../scripts/plan-windows-update-switch.ps1',import.meta.url),'utf8');
 assert.match(s,/Final backup belongs to a different maintenance session/);
 assert.match(s,/rollback-compatibility-rehearsal\.json/);
 assert.match(s,/Previous executable differs from rehearsal/);
 assert.match(s,/backwardWritesPassed/);
 assert.match(s,/activationAllowed=\$false/);
 assert.match(s,/rollbackAllowed=\$false/);
 assert.doesNotMatch(s,/Move-Item|Remove-Item|Start-Process|pg_restore|docker compose/);
});

test('Windows runtime preparation verifies copies and preserves the existing installation',()=>{
 const s=readFileSync(new URL('../scripts/prepare-windows-runtime-storage.ps1',import.meta.url),'utf8');
 assert.match(s,/Matching verified pre-activation maintenance required/);
 assert.match(s,/SetAccessRuleProtection\(\$true,\$false\)/);
 assert.match(s,/Get-RuntimeInventory \$pending/);
 assert.match(s,/Get-RuntimeInventory \$root/);
 assert.match(s,/sourcePreserved=\$true/);
 assert.match(s,/runtimeActivated=\$false/);
 assert.doesNotMatch(s,/Remove-Item|New-Item -ItemType Junction|Start-Process|pg_restore/);
});

test('Windows runtime integration plan rejects stale prepared copies and never changes active runtime',()=>{
 const s=readFileSync(new URL('../scripts/plan-windows-runtime-integration.ps1',import.meta.url),'utf8');
 assert.match(s,/Runtime copy belongs to a different maintenance session/);
 assert.match(s,/Runtime contents changed/);
 assert.match(s,/runtime-active\.json/);
 assert.match(s,/Docker Compose project identity/);
 assert.match(s,/activationAllowed=\$false/);
 assert.doesNotMatch(s,/Remove-Item|Move-Item|Start-Process|docker compose up|Set-Content/);
});

test('Windows local backup and isolated recovery resolve the same explicit runtime configuration',()=>{
 const helper=readFileSync(new URL('../scripts/windows-runtime-paths.ps1',import.meta.url),'utf8');
 const backup=readFileSync(new URL('../scripts/backup-local-postgres.ps1',import.meta.url),'utf8');
 const restore=readFileSync(new URL('../scripts/restore-local-postgres-test.ps1',import.meta.url),'utf8');
 assert.match(helper,/ARS_RUNTIME_ROOT/);
 assert.match(helper,/ReparsePoint/);
 assert.match(helper,/External runtime must be outside/);
 assert.match(helper,/\$project\.StartsWith\(\$runtime/);
 assert.match(backup,/Get-ArsWindowsBackupRuntimeRoot \$projectRoot -ProtectedMaintenance:\$clusterBound/);
 assert.match(helper,/function Get-ArsWindowsBackupRuntimeRoot/);
 assert.match(helper,/Get-ArsRegisteredPermanentRuntime/);
 assert.match(helper,/installed-update-pending\.json/);
 assert.match(helper,/Incomplete permanent runtime registration/);
 assert.match(backup,/Join-Path \$runtimeRoot \$Destination/);
 assert.match(backup,/Join-Path \$runtimeRoot 'uploads'/);
 assert.match(restore,/Get-ArsWindowsRuntimeRoot \$root/);
 assert.match(restore,/Join-Path \$runtimeRoot '\.env\.local'/);
});

test('Windows encrypted Drive backup resolves external storage before status and archive handling',()=>{
 const drive=readFileSync(new URL('../scripts/drive-backup.mjs',import.meta.url),'utf8');
 const resolver=readFileSync(new URL('../scripts/resolve-windows-backup-directory.ps1',import.meta.url),'utf8');
 const scheduler=readFileSync(new URL('../scripts/install-drive-backup.ps1',import.meta.url),'utf8');
 assert.match(resolver,/Get-ArsWindowsBackupRuntimeRoot \$root/);
 assert.match(drive,/External backup directory mismatch/);
 assert.ok(drive.indexOf('backups = await resolveBackupDirectory()')<drive.indexOf('await mkdir(backups'));
 assert.match(drive,/--immutable/);
 assert.match(drive,/--download/);
 assert.match(scheduler,/External runtime scheduling is disabled/);
});

test('desktop readiness retries native stderr in Windows PowerShell without ignoring fatal identities',()=>{
 const loop=launcher.slice(launcher.indexOf('$deadline = [Diagnostics.Stopwatch]::StartNew()'));
 assert.match(loop,/\$ErrorActionPreference='Continue'[\s\S]*verify-installed-release-readiness\.mjs[\s\S]*\$readinessExit=\$LASTEXITCODE[\s\S]*finally \{ \$ErrorActionPreference=\$savedReadinessPreference \}/);
 assert.match(loop,/if \(\$readinessExit -ne 2\) \{ throw/);
});

test('Windows desktop routes writer-loss incident to recovery window before starting a server',()=>{
 const helper=launcher.indexOf('function Show-ArsStartupHold {');
 const retained=launcher.indexOf('elseif ($DesktopLaunch -and $recoveryEntries.Count -gt 0) {');
 const marker=launcher.indexOf("$writerIncident=Join-Path $runtimeRoot '.ars-writer-loss.json'");
 const dockerStart=launcher.indexOf('Try-StartDockerCompose');
 assert.ok(helper>=0&&helper<retained&&retained<marker&&marker<dockerStart);
 // Check both paths through the shared dialog and both callers. A later
 // recovery dialog after server startup cannot satisfy this safety check.
 const dialog=launcher.slice(helper,retained).split(/\r?\n\}/,1)[0];
 assert.match(dialog,/if \(\$NormalRetry -or [^\n]+\) \{\s*& \(Join-Path \$scriptDir 'show-windows-recovery-center\.ps1'\)\s*return\s*\}/);
 assert.match(dialog,/\$choice=@\(& \(Join-Path \$scriptDir 'show-windows-recovery-center\.ps1'\) -OfferNormalRetry\)/);
 const local=launcher.slice(marker,dockerStart);
 assert.match(local,/^if \(\$DesktopLaunch -and \(\(Test-Path -LiteralPath \$writerIncident\)/m);
 for(const section of [launcher.slice(retained,marker),local]){
  const guard=section.split(/\r?\n\}/,1)[0];
  assert.match(guard,/\$launchMutex\.ReleaseMutex\(\);\$ownsLaunch=\$false\}/);
  assert.match(guard,/if \(\$coordinated\) \{throw [^\n]+\}\s+Show-ArsStartupHold\s+return\s*$/);
  assert.doesNotMatch(guard,/Start-Process|Try-StartDockerCompose|Remove-Item/);
 }
});

test('reopening a registered desktop instance retries only temporary readiness and never spawns a second server',()=>{
 const b=launcher.slice(launcher.indexOf('if ($portProcess) {'),launcher.indexOf('# A successful Docker startup'));
 assert.match(b,/if \(\$RecoveryAuthorizationDigest\) \{throw/);
 assert.match(b,/Assert-ArsExistingDesktopIdentity \$existing \$existingDigest \$owner/);
 assert.match(b,/Update-ArsStartupWait \$reopenDeadline \$reopenProgress/);
 assert.match(b,/\$reopenDeadline.Elapsed.TotalSeconds -ge 180/);
 assert.match(b,/if \(\$existingReadiness -ne 2\)/);
 assert.match(b,/if \(\$existingReadiness -eq 0\) \{\s*Assert-ArsExistingDesktopIdentity[\s\S]*?Open-ArsDesktopWindow \$owner\.Id \$existing\.startedUtc\s*return/);
 assert.doesNotMatch(b,/catch\s*\{\s*\}|Start-Process|Stop-Process|Remove-Item/);
 const identity=launcher.slice(launcher.indexOf('function Assert-ArsExistingDesktopIdentity'),launcher.indexOf('$portProcess ='));
 assert.match(identity,/StartTime\.ToUniversalTime\(\)\.Ticks/);
 assert.match(identity,/Get-FileHash/);
 assert.match(identity,/LocalAddress -cne '127\.0\.0\.1'/);
 assert.match(identity,/\$listeners.Count -ne 1/);
});

test('Windows detached verification invokes validated Node and fails closed before trusting manifest bytes',()=>{
 const helper=readFileSync(new URL('../scripts/windows-detached-signature.ps1',import.meta.url),'utf8');
 const verifier=readFileSync(new URL('../scripts/verify-windows-signature.mjs',import.meta.url),'utf8');
 assert.match(helper,/Resolve-ArsPlainNodeExecutable/);
 assert.match(helper,/Assert-ArsPlainPath \$file/);
 assert.match(helper,/& \$node \$entry \$Manifest \$Signature \$Trust/);
 assert.match(helper,/if \(\$LASTEXITCODE -ne 0\) \{throw/);
 assert.match(helper,/NODE_OPTIONS/);
 assert.match(verifier,/verify\('sha256',await readFile\(manifest\),await readFile\(trust\),await readFile\(signature\)\)/);
 assert.match(verifier,/process\.exitCode=1/);
});
