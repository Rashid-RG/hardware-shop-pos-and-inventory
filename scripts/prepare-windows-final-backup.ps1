# Retain a maintenance-gated snapshot. Never authorize release activation.
param([Parameter(Mandatory=$true)][string]$Version,[string]$Confirmation)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
. (Join-Path $PSScriptRoot 'windows-docker-cluster-identity.ps1')
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
. (Join-Path $PSScriptRoot 'windows-runtime-paths.ps1')
if ($Version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$') { throw 'Invalid release version.' }
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$root=Split-Path -Parent $PSScriptRoot
$prepared=Join-Path (Join-Path $state 'prepared-releases') $Version
$marker=Join-Path $control 'maintenance.json'
$proof=Join-Path $control 'maintenance-shutdown.json'
function Assert-Maintenance {
  $binding=Get-ArsInstalledLifecycleBinding $root $control
  Assert-ArsAdapterDefaultControl $binding
  try { $null=Assert-ArsInstalledLifecycleStopped $binding; $null=Assert-ArsPreActivationCancellation $binding } catch { throw 'Matching verified maintenance shutdown evidence required.' }
  foreach ($path in @($control,$marker,$proof)) {
    $item=Get-Item -LiteralPath $path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected maintenance reparse point.' }
  }
  $m=Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json
  $v=Get-Content -LiteralPath $proof -Raw | ConvertFrom-Json
  if ($m.schema -ne 1 -or $v.schema -ne 1 -or $m.project -ine $root -or $v.project -ine $root -or $m.pid -ne $v.pid -or $m.startedUtc -cne $v.startedUtc -or $m.requestedAt -cne $v.requestedAt -or $m.shutdownVerified -ne $false -or $v.shutdownVerified -ne $true -or $m.activationApproved -ne $false -or $v.activationApproved -ne $false) { throw 'Matching verified maintenance shutdown evidence required.' }
  if (Test-Path -LiteralPath (Join-Path $control 'instance.json')) { throw 'Managed application instance record remains.' }
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { throw 'Application listener exists; final backup blocked.' }
  $old=Get-Process -Id ([int]$m.pid) -ErrorAction SilentlyContinue
  if ($old -and $old.StartTime.ToUniversalTime().Ticks.ToString() -ceq $m.startedUtc) { throw 'Previous application process remains active.' }
  return ((Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash+':'+(Get-FileHash -LiteralPath $proof -Algorithm SHA256).Hash)
}
# Observational guard only: do not terminate sessions, revoke grants or change server configuration.
function Assert-NoObservedDatabaseClients {
  Push-Location -LiteralPath $root
  try {
    $observed=@(& node (Join-Path $PSScriptRoot 'windows-final-backup-observation.mjs'))
    if ($LASTEXITCODE -ne 0 -or $observed.Count -ne 1) {throw 'Configured database activity is not confirmed clear.'}
    $identity=$observed[0] | ConvertFrom-Json
  } finally {Pop-Location}
  $dockerIdentity=Get-ArsDockerClusterIdentity $identity.database
  Assert-ArsDockerClusterMatch $identity $dockerIdentity
  return $dockerIdentity
}
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owns=$false
$pending=$null
try {
  try { $owns=$mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owns=$true }
  if (-not $owns) { throw 'Another startup or maintenance operation is active.' }
  Assert-ArsAdapterPlainPath $prepared
  $maintenanceDigest=Assert-Maintenance
  $fingerprint=Assert-ArsPreparedFingerprint $prepared
  if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected runtime override.'}
  $runtime=Get-ArsWindowsBackupRuntimeRoot $root -ProtectedMaintenance
  $registration=Join-Path $state 'runtime-registration.json'
  $registrationHash=if (Test-Path -LiteralPath $registration) {(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant()} else {$null}
  $envPath=Join-Path $runtime '.env.local'
  Assert-ArsAdapterPlainPath $envPath
  $envHash=(Get-FileHash -LiteralPath $envPath -Algorithm SHA256).Hash
  if (-not $Confirmation) {$Confirmation=Read-Host 'Type FINAL BACKUP after confirming no other database clients are writing'}
  if ($Confirmation -cne 'FINAL BACKUP') {throw 'Explicit final backup approval required.'}
  $recovery=Join-Path $state 'update-recovery'
  New-Item -ItemType Directory -Path $recovery -Force | Out-Null
  Assert-ArsAdapterPlainPath $recovery
  $id=[guid]::NewGuid().ToString('N')
  $pending=Join-Path $recovery ('.pending-final-'+$id)
  $target=Join-Path $recovery ($Version+'-'+$id)
  New-Item -ItemType Directory -Path $pending | Out-Null
  $databaseBefore=Assert-NoObservedDatabaseClients
  $result=@(& node (Join-Path $PSScriptRoot 'windows-locked-maintenance-backup.mjs') $pending --expected-cluster $databaseBefore.database $databaseBefore.systemIdentifier $databaseBefore.databaseOid $maintenanceDigest $envHash)
  if ($LASTEXITCODE -ne 0) { throw 'Protected maintenance backup failed.' }
  $paths=@($result | Where-Object { $_ -is [string] -and $_.StartsWith('ARS_ARCHIVE=') })
  if ($paths.Count -ne 1) { throw 'Backup did not return exactly one archive.' }
  $archive=$paths[0].Substring(12)
  if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($archive)) -ine [IO.Path]::GetFullPath($pending) -or [IO.Path]::GetExtension($archive) -cne '.dump') { throw 'Unexpected archive location.' }
  & node (Join-Path $root 'scripts/verify-backup.mjs') $archive
  if ($LASTEXITCODE -ne 0) { throw 'Archive verification failed.' }
  $receiptPath=Join-Path $pending 'protected-final-backup.json'
  Assert-ArsAdapterPlainPath $receiptPath
  $receiptItem=Get-Item -LiteralPath $receiptPath -Force
  if ($receiptItem.PSIsContainer -or $receiptItem.Length -lt 1 -or $receiptItem.Length -gt 8192) {throw 'Protected final backup receipt unavailable.'}
  $receiptHash=(Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash
  $receipt=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
  $archiveHash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
  if ($receipt.schema -ne 1 -or $receipt.kind -cne 'windows-protected-final-backup' -or $receipt.maintenanceDigest -cne $maintenanceDigest -or $receipt.configDigest -cne $envHash -or $receipt.database -cne $databaseBefore.database -or $receipt.systemIdentifier -cne $databaseBefore.systemIdentifier -or $receipt.databaseOid -cne $databaseBefore.databaseOid -or $receipt.archive -cne [IO.Path]::GetFileName($archive) -or $receipt.archiveSha256 -ine $archiveHash -or $receipt.backupSetVerified -isnot [bool] -or -not $receipt.backupSetVerified -or $receipt.locksObserved -isnot [bool] -or -not $receipt.locksObserved -or $receipt.activationAllowed -isnot [bool] -or $receipt.activationAllowed -or $receipt.continuousExclusionVerified -isnot [bool] -or $receipt.continuousExclusionVerified) {throw 'Protected final backup receipt mismatch.'}
  if ($registrationHash) {
    if ($receipt.runtimeBinding.mode -cne 'permanent' -or $receipt.runtimeBinding.runtime -ine $runtime -or $receipt.runtimeBinding.registrationDigest -cne $registrationHash -or $receipt.runtimeBinding.installationIdentityDigest -cne (Get-FileHash -LiteralPath (Join-Path $state 'installation-identity.json') -Algorithm SHA256).Hash.ToLowerInvariant()) {throw 'Protected permanent runtime receipt mismatch.'}
  } elseif ($null -ne $receipt.runtimeBinding -or $runtime -ine $root) {throw 'Unexpected legacy runtime binding.'}
  $databaseAfter=Assert-NoObservedDatabaseClients
  Assert-ArsDockerClusterMatch $databaseBefore $databaseAfter
  if ($databaseBefore.containerId -cne $databaseAfter.containerId) {throw 'Database container changed during backup.'}
  if ((Assert-Maintenance) -cne $maintenanceDigest) { throw 'Maintenance evidence changed during backup.' }
  if ((Assert-ArsPreparedFingerprint $prepared).digest -cne $fingerprint.digest) { throw 'Prepared release changed during backup.' }
  if ((Get-ArsWindowsBackupRuntimeRoot $root -ProtectedMaintenance) -ine $runtime -or ($registrationHash -and (Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash.ToLowerInvariant() -cne $registrationHash) -or (-not $registrationHash -and (Test-Path -LiteralPath $registration))) {throw 'Runtime registration changed during backup.'}
  if ((Get-FileHash -LiteralPath $envPath -Algorithm SHA256).Hash -cne $envHash) { throw 'Operational configuration changed during backup.' }
  if ((Get-FileHash -LiteralPath $receiptPath -Algorithm SHA256).Hash -cne $receiptHash -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -cne $archiveHash) {throw 'Protected backup receipt or archive changed.'}
  $meta=[ordered]@{schema=1;protectedReceiptSha256=$receiptHash;version=$Version;previousProject=$root;preparedDigest=$fingerprint.digest;archive=[IO.Path]::GetFileName($archive);archiveSha256=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash;createdAt=[DateTime]::UtcNow.ToString('o');maintenanceDigest=$maintenanceDigest;database=$databaseBefore.database;systemIdentifier=$databaseBefore.systemIdentifier;databaseOid=$databaseBefore.databaseOid;managedShutdownVerified=$true;externalWritersExcluded=$false;applicationWriterLeaseDuringArchive=$true;publicTableLocksDuringArchive=$true;databaseActivityChecksPassed=$true;quiesced=$false;activationApproved=$false;restoreTestPassed=$false;note='Managed launcher shutdown verified. Application advisory lease and public table SHARE locks held during archive creation; not continuous writer exclusion across activation. Restore and compatibility evidence required.'}
  if ($registrationHash) {$meta.runtimeBinding=$receipt.runtimeBinding}
  $meta | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $pending 'recovery.json') -Encoding UTF8
  [IO.Directory]::Move($pending,$target)
  Write-Output ('ARS_FINAL_RECOVERY='+[IO.Path]::GetFileName($target))
  Write-Host "Retained maintenance backup: $target"
  Write-Host 'Maintenance remains active. No release activation approved.'
} finally {
  if ($pending -and (Test-Path -LiteralPath $pending)) { Write-Warning "Incomplete final backup retained at $pending." }
  if ($owns) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
