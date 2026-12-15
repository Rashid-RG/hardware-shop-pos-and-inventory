# Native Windows acceptance checks on a disposable GitHub-hosted runner.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'This check requires a disposable GitHub-hosted Windows runner.'
}
function Invoke-Checked([string]$Program, [string[]]$Arguments) {
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program exited with $LASTEXITCODE" }
}
Get-ChildItem -Path scripts -Recurse -Filter '*.ps1' | ForEach-Object {
  $parseErrors = $null
  $tokens = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName, [ref]$tokens, [ref]$parseErrors)
  if ($parseErrors) { throw "$($_.Name): $($parseErrors.Message)" }
}
& (Join-Path $PSScriptRoot "../owner-tools/License-Manager.ps1") -CheckUI
# Exercise the exact credential creation block under Windows PowerShell 5.1,
# the same CLR and file API used by the graphical installer.
$credentialFixture=Join-Path $env:RUNNER_TEMP ('ars-credential-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($credentialFixture)
try {
 $wizard=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'setup-wizard.ps1') -Raw
 $start=$wizard.IndexOf(' $password=New-Secret')
 $end=$wizard.IndexOf(" Write-ArsSetupCheckpoint 'credentials-created'",$start)
 if ($start -lt 0 -or $end -le $start) { throw 'Credential creation block missing.' }
 $fixtureScript=Join-Path $credentialFixture 'probe.ps1'
 $prefix=@'
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
function Assert-ArsPlainPath($path) { if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Missing test file' } }
$fixtureKey=Join-Path $root 'rsn-pilot-issuer.txt'
[IO.File]::WriteAllText($fixtureKey,('MCowBQYDK2VwAyEA'+('A'*43)+'='))
@{'rsn-pilot-issuer.txt'=@{sha256=(Get-FileHash -LiteralPath $fixtureKey -Algorithm SHA256).Hash}} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'PILOT-FILES.json')
function New-Secret { return ('a'*96) }
'@
 $suffix=@'
if ([IO.File]::ReadAllText($config) -cnotmatch 'RSN_WINDOWS_TEST_ID=rsn_biz_[a-f0-9]{32}\r?\nRSN_WINDOWS_TEST_ISSUER=MCowBQYDK2VwAyEA') { throw 'Missing TEST binding.' }
$actual=Get-Acl -LiteralPath $config
if (-not $actual.AreAccessRulesProtected) { throw 'Credential ACL inheritance enabled.' }
$rules=@($actual.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
if ($rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $identity.Value -or $rules[0].AccessControlType -ne 'Allow') { throw 'Unexpected credential ACL.' }
if ([IO.File]::ReadAllText($config) -notmatch 'ARS_WINDOWS_DB_PASSWORD=a{96}') { throw 'Credential content missing.' }
try {
 $duplicate=[IO.FileStream]::new($config,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$acl)
 $duplicate.Dispose()
 throw 'Existing credential file was overwritten.'
} catch [IO.IOException] {}
Write-Host 'Windows PowerShell credential creation and exclusive ACL verified.'
'@
 [IO.File]::WriteAllText($fixtureScript,$prefix+[Environment]::NewLine+$wizard.Substring($start,$end-$start)+[Environment]::NewLine+$suffix)
 Invoke-Checked (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') @('-NoProfile','-ExecutionPolicy','Bypass','-File',$fixtureScript)
} finally { Remove-Item -LiteralPath $credentialFixture -Recurse -Force }

& (Join-Path $PSScriptRoot 'test-windows-desktop-restart-review.ps1')
& (Join-Path $PSScriptRoot 'test-windows-installed-lifecycle.ps1')
& (Join-Path $PSScriptRoot 'test-windows-prepared-fingerprint.ps1')
& (Join-Path $PSScriptRoot 'test-windows-install-recovery-tools.ps1')
& (Join-Path $PSScriptRoot 'test-windows-identity-probe-bundle.ps1')
& (Join-Path $PSScriptRoot 'test-windows-setup-destination.ps1')
& (Join-Path $PSScriptRoot 'test-windows-prerequisite-docker.ps1')
Invoke-Checked (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') @('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $PSScriptRoot 'test-windows-compatibility-native-command.ps1'))
& (Join-Path $PSScriptRoot 'test-windows-prepare-repair.ps1')
& (Join-Path $PSScriptRoot 'test-windows-repair-backup-review.ps1')
& (Join-Path $PSScriptRoot 'test-windows-repair-readiness.ps1')
& (Join-Path $PSScriptRoot 'test-windows-repair-native-probe.ps1')
& (Join-Path $PSScriptRoot 'test-windows-repair-rollback-preparation.ps1')
& (Join-Path $PSScriptRoot 'test-windows-repair-interruption.ps1')
& (Join-Path $PSScriptRoot 'test-windows-repair-activation-plan.ps1')
& (Join-Path $PSScriptRoot 'test-windows-uninstall-preview.ps1')
& (Join-Path $PSScriptRoot 'test-windows-uninstall-backup-review.ps1')
& (Join-Path $PSScriptRoot 'test-windows-uninstall-backup-preparation.ps1')
& (Join-Path $PSScriptRoot 'test-windows-uninstall-restore.ps1')
& (Join-Path $PSScriptRoot 'test-windows-installation-identity.ps1')
& (Join-Path $PSScriptRoot 'test-windows-desktop-registration.ps1')
& (Join-Path $PSScriptRoot 'test-windows-maintenance-shortcut.ps1')
Invoke-Checked 'node' @('--test',(Join-Path (Split-Path -Parent $PSScriptRoot) 'tests/windows-maintenance-menu-ui.test.mjs'))
& (Join-Path $PSScriptRoot 'test-windows-direct-maintenance-shortcut.ps1')
Invoke-Checked 'node' @('--test','tests/windows-maintenance-launcher-reliability.test.mjs','tests/windows-maintenance-bridge.test.mjs','tests/windows-maintenance-usability.test.mjs','tests/desktop-startup-incident.test.mjs','tests/windows-desktop-resume.test.mjs','tests/windows-drained-restart-navigation.test.mjs','tests/windows-writer-loss-observation.test.mjs','tests/desktop-readiness-database.test.mjs','tests/windows-idle-incident-review.test.mjs','tests/desktop-exclusive-review.test.mjs','tests/idle-incident-baseline.test.mjs','tests/windows-offered-update-preparation.test.mjs')
& (Join-Path $PSScriptRoot 'test-windows-uninstall-shutdown.ps1')
& (Join-Path $PSScriptRoot 'test-windows-uninstall-cancellation.ps1')
& (Join-Path $PSScriptRoot 'test-windows-uninstall-cancellation-rehearsal.ps1')
& (Join-Path $PSScriptRoot 'test-windows-maintenance-job.ps1')

$supervisorFixture=Join-Path $env:RUNNER_TEMP ('ars-supervisor-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($supervisorFixture)
try {
  $compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {throw 'Native C# compiler unavailable.'}
  $supervisor=Join-Path $supervisorFixture 'maintenance-supervisor.exe'
  $sources=@('windows-maintenance-job.cs','windows-maintenance-suspended-worker.cs','windows-maintenance-cancellation-bridge.cs','windows-maintenance-supervisor.cs') | ForEach-Object {Join-Path $PSScriptRoot $_}
  Invoke-Checked $compiler (@('/nologo','/target:exe',('/out:'+$supervisor))+$sources)
  Invoke-Checked 'node' @((Join-Path $PSScriptRoot 'test-windows-maintenance-supervisor.mjs'),$supervisor,$supervisorFixture)
} finally {Remove-Item -LiteralPath $supervisorFixture -Recurse -Force}

Invoke-Checked 'node' @('--test','tests/uninstall-table-fingerprints.test.mjs')
& (Join-Path $PSScriptRoot 'rehearse-windows-switch-journal.ps1') -Rollback -RepairFixture -HttpReadiness
& (Join-Path $PSScriptRoot 'rehearse-windows-switch-journal.ps1') -HttpReadiness
& (Join-Path $PSScriptRoot 'rehearse-windows-switch-journal.ps1') -Rollback -HttpReadiness -FailedRollback
& (Join-Path $PSScriptRoot 'rehearse-windows-switch-journal.ps1') -Rollback -HttpReadiness -CandidateExited
$postgresRoot = Join-Path $env:ProgramFiles 'PostgreSQL'
$bin = Get-ChildItem $postgresRoot -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'bin/initdb.exe') } |
  Sort-Object { [int]$_.Name } -Descending | Select-Object -First 1
if (-not $bin) { throw 'PostgreSQL tools are missing on the Windows runner.' }
$env:Path = "$(Join-Path $bin.FullName 'bin');$env:Path"
$cluster = Join-Path $env:RUNNER_TEMP ("ars-postgres-" + [guid]::NewGuid())
$log = "$cluster.log"
Invoke-Checked 'initdb' @('-D', $cluster, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C')
Invoke-Checked 'pg_ctl' @('-D', $cluster, '-l', $log, '-o', '-h 127.0.0.1 -p 55432', '-w', 'start')
try {
  Invoke-Checked 'createdb' @('-h','127.0.0.1','-p','55432','-U','postgres','hardware_pos_ci')
  $env:DATABASE_URL = 'postgresql://postgres@127.0.0.1:55432/hardware_pos_ci'
  $env:JWT_SECRET = 'ci-only-disposable-windows-session-secret'
  Invoke-Checked 'node' @('--test','tests/windows-protected-switch.integration.mjs')
  Invoke-Checked 'node' @('--test','tests/postgres-repair-exclusion.integration.mjs')
  Invoke-Checked 'node' @('--import','tsx','--test','--test-concurrency=1',
    'tests/postgres-checkout.integration.mjs','tests/postgres-credit.integration.mjs',
    'tests/postgres-purchases.integration.mjs','tests/postgres-product-intake.integration.mjs')
} finally {
  Invoke-Checked 'pg_ctl' @('-D',$cluster,'-m','fast','-w','stop')
}
& (Join-Path $PSScriptRoot 'test-windows-native-startup-ci.ps1') -Project (Split-Path -Parent $PSScriptRoot) -PostgresBin (Join-Path $bin.FullName 'bin')
