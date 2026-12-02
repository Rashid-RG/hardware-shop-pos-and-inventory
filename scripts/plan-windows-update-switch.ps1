# Read-only activation preflight. No release switch, database restore or approval.
param([Parameter(Mandatory=$true)][string]$RecoveryId)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
. (Join-Path $PSScriptRoot 'windows-runtime-paths.ps1')
if ($RecoveryId -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$') { throw 'Invalid recovery identifier.' }
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$folder=Join-Path (Join-Path $state 'update-recovery') $RecoveryId
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owns=$false
function Read-Evidence([string]$Path) {
  $item=Get-Item -LiteralPath $Path -Force
  if ($item.PSIsContainer -or $item.Length -gt 1048576 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid evidence file.' }
  Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
}
try {
  try { $owns=$mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owns=$true }
  if (-not $owns) { throw 'Another startup or maintenance operation is active.' }
  foreach ($dir in @($state,$control,(Split-Path -Parent $folder),$folder)) {
    if ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected evidence directory reparse point.' }
  }
  $m=Read-Evidence (Join-Path $folder 'recovery.json')
  if ($m.schema -ne 1 -or $m.previousProject -ine $root -or $m.activationApproved -ne $false -or $m.managedShutdownVerified -ne $true -or $m.databaseActivityChecksPassed -ne $true -or $m.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$' -or $RecoveryId -cnotlike ($m.version+'-*') -or $m.archive -cnotmatch '^ars-[A-Za-z0-9_-]+\.dump$') { throw 'Matching final maintenance recovery record required.' }
  $marker=Join-Path $control 'maintenance.json'
  $proof=Join-Path $control 'maintenance-shutdown.json'
  $a=Read-Evidence $marker
  $b=Read-Evidence $proof
  if ($a.schema -ne 1 -or $b.schema -ne 1 -or $a.project -ine $root -or $b.project -ine $root -or $a.pid -ne $b.pid -or $a.startedUtc -cne $b.startedUtc -or $a.requestedAt -cne $b.requestedAt -or $a.shutdownVerified -ne $false -or $b.shutdownVerified -ne $true -or $a.activationApproved -ne $false -or $b.activationApproved -ne $false) { throw 'Matching verified maintenance state required.' }
  $digest=(Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash+':'+(Get-FileHash -LiteralPath $proof -Algorithm SHA256).Hash
  if ($digest -cne $m.maintenanceDigest) { throw 'Final backup belongs to a different maintenance session.' }
  if ((Test-Path -LiteralPath (Join-Path $control 'instance.json')) -or (Test-Path -LiteralPath (Join-Path $control 'activation.json'))) { throw 'Existing managed instance or activation evidence blocks preflight.' }
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { throw 'Application listener exists.' }
  $old=Get-Process -Id ([int]$a.pid) -ErrorAction SilentlyContinue
  if ($old -and $old.StartTime.ToUniversalTime().Ticks.ToString() -ceq $a.startedUtc) { throw 'Previous application process remains active.' }
  $archive=Join-Path $folder $m.archive
  if ((Get-Item -LiteralPath $archive -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected archive reparse point.' }
  & node (Join-Path $root 'scripts/verify-backup.mjs') $archive | Out-Host
  if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -cne $m.archiveSha256) { throw 'Final archive verification failed.' }
  # A legacy final archive is still usable for recovery, but not for this
  # update preflight: require the receipt written under the protected locks.
  $receiptPath=Join-Path $folder 'protected-final-backup.json'
  if ($m.protectedReceiptSha256 -cnotmatch '^[A-F0-9]{64}$' -or (Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash -cne $m.protectedReceiptSha256) {throw 'New protected final backup receipt required.'}
  $receipt=Read-Evidence $receiptPath
  if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected runtime override.'}
  $runtime=Get-ArsWindowsBackupRuntimeRoot $root -ProtectedMaintenance
  $registration=Join-Path $state 'runtime-registration.json'
  $registrationHash=if (Test-Path -LiteralPath $registration) {(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant()} else {$null}
  $config=Join-Path $runtime '.env.local'
  $configItem=Get-Item -LiteralPath $config -Force
  if ($configItem.PSIsContainer -or ($configItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid operational configuration.'}
  $configHash=(Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash
  if ($receipt.schema -ne 1 -or $receipt.kind -cne 'windows-protected-final-backup' -or $receipt.maintenanceDigest -cne $digest -or $receipt.configDigest -cne $configHash -or $receipt.database -cne $m.database -or $receipt.systemIdentifier -cne $m.systemIdentifier -or $receipt.databaseOid -cne $m.databaseOid -or $receipt.archive -cne $m.archive -or $receipt.archiveSha256 -ine $m.archiveSha256 -or $receipt.backupSetVerified -isnot [bool] -or -not $receipt.backupSetVerified -or $receipt.locksObserved -isnot [bool] -or -not $receipt.locksObserved -or $receipt.activationAllowed -isnot [bool] -or $receipt.activationAllowed -or $receipt.continuousExclusionVerified -isnot [bool] -or $receipt.continuousExclusionVerified) {throw 'Protected final backup receipt mismatch.'}
  if ($registrationHash) {
    if ($receipt.runtimeBinding.mode -cne 'permanent' -or $receipt.runtimeBinding.runtime -ine $runtime -or $receipt.runtimeBinding.registrationDigest -cne $registrationHash -or $receipt.runtimeBinding.installationIdentityDigest -cne (Get-FileHash -LiteralPath (Join-Path $state 'installation-identity.json') -Algorithm SHA256).Hash.ToLowerInvariant() -or ($m.runtimeBinding|ConvertTo-Json -Compress) -cne ($receipt.runtimeBinding|ConvertTo-Json -Compress)) {throw 'Protected permanent runtime receipt mismatch.'}
  } elseif ($null -ne $receipt.runtimeBinding -or $null -ne $m.runtimeBinding -or $runtime -ine $root) {throw 'Unexpected legacy runtime binding.'}
  $prepared=Join-Path (Join-Path $state 'prepared-releases') $m.version
  if ((Assert-ArsPreparedFingerprint $prepared).digest -cne $m.preparedDigest) { throw 'Candidate build differs from recovery record.' }
  $r=Read-Evidence (Join-Path $folder 'rollback-compatibility-rehearsal.json')
  if ($r.schema -ne 1 -or $r.recoveryId -cne $RecoveryId -or $r.version -cne $m.version -or $r.archiveSha256 -cne $m.archiveSha256 -or $r.preparedDigest -cne $m.preparedDigest -or $r.activationApproved -ne $false) { throw 'Matching rollback rehearsal evidence required.' }
  foreach ($flag in @('offlineRestorePassed','candidateStartupPassed','authenticatedReadsPassed','authenticatedWritesPassed','historicalRowsCompared','backwardStartupPassed','backwardReadsPassed','backwardWritesPassed')) {
    if ($r.$flag -ne $true) { throw "Required rehearsal check failed: $flag" }
  }
  if ((Get-ArsPreparedFingerprint (Join-Path $root 'dist')).digest -cne $r.previousBuildDigest) { throw 'Previous executable differs from rehearsal.' }
  if ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash -cne $m.protectedReceiptSha256 -or (Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash -cne $configHash -or (Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash+':'+(Get-FileHash -LiteralPath $proof -Algorithm SHA256).Hash -cne $digest) {throw 'Protected backup binding changed during preflight.'}
  if ((Get-ArsWindowsBackupRuntimeRoot $root -ProtectedMaintenance) -ine $runtime -or ($registrationHash -and (Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant() -cne $registrationHash) -or (-not $registrationHash -and (Test-Path -LiteralPath $registration))) {throw 'Runtime registration changed during preflight.'}
  $blockers=@('Continuous database writer exclusion not implemented or independently verified.','Native Windows runtime and physical acceptance not verified.','Stable runtime storage and atomic version switch not implemented.','Explicit activation approval required.')
  [ordered]@{schema=1;recoveryId=$RecoveryId;currentProject=$root;candidateProject=$prepared;candidateVersion=$m.version;archive=$archive;evidenceMatched=$true;activationAllowed=$false;rollbackAllowed=$false;blockers=$blockers} | ConvertTo-Json -Depth 4
} finally {
  if ($owns) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
