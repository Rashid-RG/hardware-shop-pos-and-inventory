# Explicit offline publication of a verified prepared runtime copy.
# Source files, PostgreSQL volume, shutdown evidence, and backup archives
# are retained. Does not start POS, cancel maintenance or restore the DB.
param([Parameter(Mandatory=$true)][string]$Archive,[string]$Confirmation)
$ErrorActionPreference='Stop'
if ($Confirmation -cne 'MAP VERIFIED RUNTIME') {throw 'Explicit offline runtime migration approval required.'}
if ($env:ARS_RUNTIME_ROOT) {throw 'Run migration from the registered original installation.'}
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$prepared=Join-Path $state 'runtime-prepared'
$runtime=Join-Path $state 'runtime'
$incident=Join-Path $control 'runtime-migration-interrupted.json'
$receipt=Join-Path $state 'runtime-registration.json'
$binding=Join-Path $control 'database-binding.json'
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
. (Join-Path $PSScriptRoot 'windows-desktop-registration.ps1')
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
function Get-PlainDigest([string]$Path) {
 Assert-ArsPlainPath $Path
 if ((Get-Item -LiteralPath $Path -Force).PSIsContainer) {throw 'Expected regular evidence file.'}
 return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Read-MigrationRecord([string]$Path) {
 $null=Get-PlainDigest $Path
 $info=Get-Item -LiteralPath $Path -Force
 if ($info.Length -lt 1 -or $info.Length -gt 65536) {throw 'Invalid runtime migration evidence.'}
 return (Get-Content -LiteralPath $Path -Raw|ConvertFrom-Json)
}
function Write-MigrationRecord([string]$Path,$Record) {
 $bytes=[Text.Encoding]::UTF8.GetBytes(($Record|ConvertTo-Json -Depth 8 -Compress))
 $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try {$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
}
function Assert-ScheduledBackupsStopped {
 # A legacy scheduled task can still target the original files. Do not
 # disable, delete or alter the owner's schedule without their approval.
 $tasks=@(Get-ScheduledTask -ErrorAction Stop|Where-Object {
  $_.TaskName -like '*ARS*Backup*' -or @($_.Actions|Where-Object {
   ($_.Arguments -and $_.Arguments.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0) -or
   ($_.WorkingDirectory -and $_.WorkingDirectory -ieq $root)
  }).Count
 })
 foreach ($task in $tasks) {
  if ($task.State -ne 'Disabled' -or $task.Settings.Enabled -ne $false) {throw 'Disable and review existing ARS scheduled backup tasks before migration.'}
 }
 foreach ($folder in @((Join-Path $root 'backups'),(Join-Path $prepared 'backups'),(Join-Path $runtime 'backups'))) {
  if (Test-Path -LiteralPath $folder) {
   Assert-ArsPlainPath $folder
   if (@(Get-ChildItem -LiteralPath $folder -Force|Where-Object {$_.Name -in @('.ars-local-backup.lock','.ars-drive-backup.lock','.ars-drive-recovery.lock')}).Count) {throw 'An active or interrupted backup blocks migration.'}
  }
 }
}
function Get-MigrationSnapshot([bool]$Published) {
 $life=Get-ArsInstalledLifecycleBinding $root $control
 $null=Assert-ArsInstalledLifecycleStopped $life
 $null=Review-ArsInstallationIdentity $root $state
 $null=Review-ArsDesktopRegistration $root $state ([Environment]::GetFolderPath('DesktopDirectory')) ([Environment]::GetFolderPath('Programs'))
 $allowed=@('maintenance.json','maintenance-shutdown.json','database-binding.json','runtime-migration-interrupted.json')
 $blocked=@(Get-ChildItem -LiteralPath $control -Force|Where-Object {
  $_.Name -notin $allowed -and ($_.Name -match '^(installed-|runtime-|handoff-|repair-|switch-|activation|instance\.json|journal-history-)')
 })
 if ($blocked.Count) {throw 'Unrelated update or recovery evidence blocks runtime migration.'}
 if (Test-Path -LiteralPath (Join-Path $root '.ars-writer-loss.json')) {throw 'Writer reconciliation required.'}
 Assert-ScheduledBackupsStopped
 $old=$env:ARS_RUNTIME_ROOT
 try {
  $env:ARS_RUNTIME_ROOT=$null
  & (Join-Path $PSScriptRoot 'windows-database-binding.ps1')|Out-Null
  $selected=if ($Published) {$runtime} else {$prepared}
  $env:ARS_RUNTIME_ROOT=$selected
  & (Join-Path $PSScriptRoot 'windows-database-binding.ps1')|Out-Null
 } finally {$env:ARS_RUNTIME_ROOT=$old}
 $raw=@(& (Join-Path $PSScriptRoot 'plan-windows-runtime-integration.ps1') -PublishedCopy:$Published)
 $plan=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($plan.schema -ne 1 -or $plan.inventoryMatched -ne $true -or $plan.existingProject -ine $root -or $plan.preparedRuntime -ine $selected -or $plan.activationAllowed -ne $false) {throw 'Prepared runtime inventory mismatch.'}
 $record=Read-MigrationRecord (Join-Path $selected 'runtime-preparation.json')
 if ($record.sourcePreserved -ne $true -or $record.activationApproved -ne $false) {throw 'Unverified storage copy.'}
 $archivePath=[IO.Path]::GetFullPath($Archive)
 if ((Split-Path -Parent $archivePath) -ine (Join-Path $root 'backups') -or [IO.Path]::GetFileName($archivePath) -cnotmatch '^ars-hardware_pos_ars-[A-Za-z0-9_-]+-with-uploads\.dump$') {throw 'Select a retained full backup in the original backup directory.'}
 $archiveDigest=Get-PlainDigest $archivePath
 $proof=Read-MigrationRecord (Join-Path $control 'maintenance-shutdown.json')
 if ((Get-Item -LiteralPath $archivePath).LastWriteTimeUtc -lt ([DateTimeOffset]::Parse($proof.completedAt)).UtcDateTime) {throw 'A verified backup created after shutdown is required.'}
 & node (Join-Path $PSScriptRoot 'verify-backup.mjs') $archivePath *> $null
 if ($LASTEXITCODE -ne 0) {throw 'Full backup checksums failed.'}
 if ((Get-PlainDigest $archivePath) -cne $archiveDigest) {throw 'Backup changed during verification.'}
 return [ordered]@{schema=1;kind='windows-offline-runtime-migration';project=$root;runtime=$runtime;desktopSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;holdDigest=(Get-PlainDigest (Join-Path $control 'maintenance.json'));shutdownDigest=(Get-PlainDigest (Join-Path $control 'maintenance-shutdown.json'));preparationDigest=(Get-PlainDigest (Join-Path $selected 'runtime-preparation.json'));databaseBindingDigest=(Get-PlainDigest $binding);installationIdentityDigest=(Get-PlainDigest (Join-Path $state 'installation-identity.json'));archive=$archivePath;archiveDigest=$archiveDigest;activationAllowed=$false}
}
try {
 try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true}
 if (-not $owned) {throw 'Another startup or maintenance operation is active.'}
 foreach ($path in @($root,$state,$control,$binding)) {Assert-ArsPlainPath $path}
 $published=Test-Path -LiteralPath $runtime
 $staged=Test-Path -LiteralPath $prepared
 if ($published -eq $staged) {throw 'Exactly one prepared runtime location required; all existing data retained.'}
 if ($published -and -not (Test-Path -LiteralPath $incident)) {throw 'Published runtime without migration incident requires review.'}
 $snapshot=Get-MigrationSnapshot $published
 $serialized=$snapshot|ConvertTo-Json -Depth 8 -Compress
 if (Test-Path -LiteralPath $incident) {
  $null=Read-MigrationRecord $incident
  if ((Get-Content -LiteralPath $incident -Raw) -cne $serialized) {throw 'Interrupted migration evidence differs.'}
 } else {
  if (Test-Path -LiteralPath $receipt) {throw 'Runtime registration already exists.'}
  Write-MigrationRecord $incident $snapshot
 }
 $incidentDigest=Get-PlainDigest $incident
 if (((Get-MigrationSnapshot $published)|ConvertTo-Json -Depth 8 -Compress) -cne $serialized) {throw 'Storage changed before publication.'}
 if (-not $published) {[IO.Directory]::Move($prepared,$runtime)}
 # Crash before this point leaves the marker and either the original
 # prepared directory or the published directory. Retrying verifies both
 # the original files and the exact retained snapshot; no overwrite.
 if (((Get-MigrationSnapshot $true)|ConvertTo-Json -Depth 8 -Compress) -cne $serialized -or (Get-PlainDigest $incident) -cne $incidentDigest) {throw 'Published runtime differs; maintenance remains active.'}
 $registration=[ordered]@{schema=1;kind='windows-migrated-runtime-registration';project=$root;runtime=$runtime;desktopSid=$snapshot.desktopSid;originalConfigurationRetained=$true;databaseBindingDigest=$snapshot.databaseBindingDigest;installationIdentityDigest=$snapshot.installationIdentityDigest;migrationDigest=$incidentDigest;activationAllowed=$false}
 if (Test-Path -LiteralPath $receipt) {
  $null=Read-MigrationRecord $receipt
  if ((Get-Content -LiteralPath $receipt -Raw) -cne ($registration|ConvertTo-Json -Compress)) {throw 'Conflicting registration; no overwrite.'}
 } else {Write-MigrationRecord $receipt $registration}
 $null=Get-ArsRegisteredPermanentRuntime $root $state
 $history=Join-Path $state ('runtime-migration-'+$incidentDigest+'.json')
 if (-not (Test-Path -LiteralPath $history)) {Write-MigrationRecord $history $snapshot}
 if ((Get-PlainDigest $history) -cne $incidentDigest -or ((Get-MigrationSnapshot $true)|ConvertTo-Json -Depth 8 -Compress) -cne $serialized -or (Get-PlainDigest $incident) -cne $incidentDigest) {throw 'Migration completion evidence differs.'}
 # Clear only this migration's marker, after durable registration. The
 # original maintenance and verified shutdown records remain untouched.
 Remove-Item -LiteralPath $incident
 [ordered]@{schema=1;runtimeMapped=$true;originalsRetained=$true;maintenanceRetained=$true;databaseRestored=$false;startupAllowed=$false;activationAllowed=$false}|ConvertTo-Json
} finally {
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
