# Read-only backup observation, never authorizes repair or startup.
. (Join-Path $PSScriptRoot 'windows-prepare-repair.ps1')
function Get-ArsRepairReviewBinding([string]$project,[string]$state,[string]$folder) {
 foreach ($path in @($project,$state,$folder)) { Assert-ArsPlainPath $path }
 if ((Split-Path -Parent $folder) -ine $state -or (Split-Path -Leaf $folder) -cnotmatch '^repair-preparation-[a-f0-9]{32}$') { throw 'Managed repair folder required.' }
 $candidate=Join-Path $folder 'candidate'
 $receiptHash=Get-ArsRepairMetadataHash $folder 'repair-preparation.json'
 $receipt=Get-Content -LiteralPath (Join-Path $folder 'repair-preparation.json') -Raw | ConvertFrom-Json
 if ($receipt.schema -ne 1 -or $receipt.candidate -ine $candidate -or $receipt.sourceVerified -ne $true) { throw 'Invalid repair receipt.' }
 foreach ($flag in @('backupVerified','activationAllowed','startupAllowed','repairApplied')) {
  if ($receipt.$flag -isnot [bool] -or $receipt.$flag) { throw 'Invalid authorization flag.' }
 }
 $manifest=Get-ArsRepairMetadataHash $project 'PILOT-FILES.json'
 $release=Get-ArsRepairMetadataHash $project 'PILOT-RELEASE.json'
 if ($manifest -ine $receipt.manifestSha256 -or $release -ine $receipt.releaseSha256 -or (Get-ArsRepairMetadataHash $candidate 'PILOT-FILES.json') -cne $manifest -or (Get-ArsRepairMetadataHash $candidate 'PILOT-RELEASE.json') -cne $release) { throw 'Repair metadata changed.' }
 $files=Get-Content -LiteralPath (Join-Path $candidate 'PILOT-FILES.json') -Raw | ConvertFrom-Json
 foreach ($record in $files.PSObject.Properties) {
  $name=$record.Name
  if ($name -match '[\\:*?"<>|\x00-\x1f]' -or $name.StartsWith('/') -or $name -match '(^|/)(\.{1,2})(/|$)' -or $name -match '(^|/)[^/]*[. ](/|$)' -or $name.Contains('//')) { throw 'Invalid candidate path.' }
  if ((Get-ArsRepairMetadataHash $candidate $name) -ine $record.Value.sha256) { throw 'Candidate file changed.' }
 }
 if ((Get-ArsRepairMetadataHash $folder 'repair-preparation.json') -cne $receiptHash) { throw 'Repair receipt changed.' }
 [ordered]@{receiptDigest=$receiptHash;manifestDigest=$manifest;releaseDigest=$release}
}
# Already registered storage uses a dedicated read-only repair preflight.
# Never prepare a migration copy or use the installer configuration for it.
function Get-ArsRepairBackupPlan([string]$project,[string]$recoveryId) {
 $ErrorActionPreference='Stop'
 if ($recoveryId -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$') {throw 'Invalid recovery identifier.'}
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $control=Join-Path $state 'desktop-control'
 $registration=Join-Path $state 'runtime-registration.json'
 if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected repair runtime override.'}
 if (@(Get-ChildItem -LiteralPath $state -Force | Where-Object {$_.Name -like '.fresh-runtime-*' -or $_.Name -like '.migration-runtime-*'}).Count) {throw 'Incomplete runtime registration.'}
 if (-not (Test-Path -LiteralPath $registration)) {
  if (Test-Path -LiteralPath (Join-Path $state 'runtime')) {throw 'Incomplete runtime registration.'}
  return ((@(& (Join-Path $project 'scripts/plan-windows-runtime-activation.ps1') -RecoveryId $recoveryId) -join [Environment]::NewLine)|ConvertFrom-Json)
 }
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 . (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
 foreach ($name in @('installed-selected-release.json','installed-operational-release.json','installed-update-pending.json','repair-interrupted.json','runtime-migration-interrupted.json')) {
  if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Dedicated recovery required.'}
 }
 $runtime=Get-ArsRegisteredPermanentRuntime $project $state
 $lifecycle=Get-ArsInstalledLifecycleBinding $project $control
 $shutdown=Assert-ArsPreActivationCancellation $lifecycle
 $recovery=Join-Path (Join-Path $state 'update-recovery') $recoveryId
 $paths=@($registration,(Join-Path $state 'installation-identity.json'),(Join-Path $control 'database-binding.json'),(Join-Path $runtime '.env.local'),(Join-Path $recovery 'recovery.json'),(Join-Path $recovery 'protected-final-backup.json'),(Join-Path $recovery 'rollback-compatibility-rehearsal.json'))
 $hashes=@()
 foreach ($p in $paths) {Assert-ArsPlainPath $p;$hashes+=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
 $switch=(@(& (Join-Path $project 'scripts/plan-windows-update-switch.ps1') -RecoveryId $recoveryId) -join [Environment]::NewLine)|ConvertFrom-Json
 if ($switch.schema -ne 1 -or $switch.recoveryId -cne $recoveryId -or $switch.currentProject -ine $project -or $switch.evidenceMatched -isnot [bool] -or -not $switch.evidenceMatched -or $switch.activationAllowed -ne $false -or $switch.rollbackAllowed -ne $false) {throw 'Registered repair backup preflight failed.'}
 $saved=$env:ARS_RUNTIME_ROOT
 try {
  $env:ARS_RUNTIME_ROOT=$runtime
  $binding=(@(& (Join-Path $project 'scripts/windows-database-binding.ps1')) -join [Environment]::NewLine)|ConvertFrom-Json
  if ($binding.schema -ne 1 -or $binding.bindingMatched -isnot [bool] -or -not $binding.bindingMatched -or $binding.activationAllowed -ne $false) {throw 'Registered database binding failed.'}
 } finally {$env:ARS_RUNTIME_ROOT=$saved}
 if ((Get-ArsRegisteredPermanentRuntime $project $state) -ine $runtime -or (Assert-ArsPreActivationCancellation $lifecycle) -cne $shutdown) {throw 'Registered repair runtime or shutdown changed.'}
 for ($i=0;$i -lt $paths.Count;$i++) {Assert-ArsPlainPath $paths[$i];if ((Get-FileHash -LiteralPath $paths[$i] -Algorithm SHA256).Hash.ToLowerInvariant() -cne $hashes[$i]) {throw 'Registered repair evidence changed.'}}
 $locks=@(Get-ChildItem -LiteralPath (Join-Path $runtime 'backups') -Force | Where-Object {$_.Name -in @('.ars-drive-backup.lock','.ars-local-backup.lock','.ars-drive-recovery.lock')})
 if ($locks.Count) {throw 'Unresolved backup lock.'}
 [ordered]@{schema=1;kind='windows-registered-repair-backup-plan';recoveryId=$recoveryId;runtime=$runtime;registrationDigest=$hashes[0];installationIdentityDigest=$hashes[1];databaseBindingDigest=$hashes[2];configurationDigest=$hashes[3];protectedBackupDigest=$hashes[5];runtimeInventoryMatched=$true;recoveryEvidenceMatched=$true;registeredDatabaseBindingMatched=$true;runtimeActivated=$false;activationAllowed=$false}
}
function Test-ArsRepairBackupPlan($plan,[string]$recoveryId) {
 if ($plan.schema -ne 1 -or $plan.recoveryId -cne $recoveryId) { throw 'Recovery identity mismatch.' }
 $checks=@('runtimeInventoryMatched','recoveryEvidenceMatched')
 if ($plan.kind -ceq 'windows-registered-repair-backup-plan') {
  if ($plan.runtime -isnot [string] -or -not [IO.Path]::IsPathRooted($plan.runtime)) {throw 'Invalid registered runtime path.'}
  foreach ($key in @('registrationDigest','installationIdentityDigest','databaseBindingDigest','configurationDigest','protectedBackupDigest')) {
   if ($plan.$key -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid registered runtime evidence.'}
  }
  $checks+= 'registeredDatabaseBindingMatched'
 } else {
  $checks+= @('originalDatabaseBindingMatched','preparedDatabaseBindingMatched')
 }
 foreach ($flag in $checks) {
  if ($plan.$flag -isnot [bool] -or -not $plan.$flag) { throw 'Backup preflight incomplete.' }
 }
 foreach ($flag in @('runtimeActivated','activationAllowed')) {
  if ($plan.$flag -isnot [bool] -or $plan.$flag) { throw 'Unexpected authorization.' }
 }
}
function Review-ArsRepairBackup([string]$project,[string]$folder,[string]$recoveryId) {
 if ($recoveryId -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$') { throw 'Invalid recovery identifier.' }
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $control=Join-Path $state 'desktop-control'
 $mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
 $owned=$false
 try {
  try { $owned=$mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned=$true; throw 'Interrupted maintenance requires review.' }
  if (-not $owned) { throw 'Another maintenance operation is active.' }
  Assert-ArsPlainPath $control
  $markers=@('runtime-activation-interrupted.json','runtime-switch-intent.json','runtime-migration-interrupted.json','handoff-pending.json','switch-journal.json')
  if (@(Get-ChildItem -LiteralPath $control -Force | Where-Object Name -in $markers).Count) { throw 'Unresolved maintenance evidence.' }
  $before=Get-ArsRepairReviewBinding $project $state $folder
  $recovery=Join-Path (Join-Path $state 'update-recovery') $recoveryId
  $evidence=[ordered]@{}
  foreach ($name in @('recovery.json','rollback-compatibility-rehearsal.json')) { $evidence[$name]=Get-ArsRepairMetadataHash $recovery $name }
  $plan=Get-ArsRepairBackupPlan $project $recoveryId
  Test-ArsRepairBackupPlan $plan $recoveryId
  $again=Get-ArsRepairReviewBinding $project $state $folder
  if (($before | ConvertTo-Json -Compress) -cne ($again | ConvertTo-Json -Compress)) { throw 'Repair evidence changed.' }
  foreach ($name in $evidence.Keys) { if ((Get-ArsRepairMetadataHash $recovery $name) -cne $evidence[$name]) { throw 'Recovery evidence changed.' } }
  $record=[ordered]@{schema=1;kind='windows-repair-backup-observation';binding=$before;recoveryId=$recoveryId;evidence=$evidence;backupEvidenceMatched=$true;repairCandidateRestoreTested=$false;continuousExclusionVerified=$false;activationAllowed=$false;startupAllowed=$false;repairApplied=$false}
  if ($plan.kind -ceq 'windows-registered-repair-backup-plan') {$record.runtimeBinding=$plan}
  $stream=[IO.File]::Open((Join-Path $folder 'backup-observation.json'),[IO.FileMode]::CreateNew)
  try {
   $bytes=[Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Depth 6))
   $stream.Write($bytes,0,$bytes.Length)
   $stream.Flush($true)
  } finally { $stream.Dispose() }
 } finally {
  if ($owned) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
 }
}

function Assert-ArsRepairBackupRuntime($observation,$plan) {
 if ($plan.kind -ceq 'windows-registered-repair-backup-plan') {
  if (-not $observation.runtimeBinding -or ($observation.runtimeBinding|ConvertTo-Json -Depth 8 -Compress) -cne ($plan|ConvertTo-Json -Depth 8 -Compress)) {throw 'Registered repair backup observation changed.'}
 } elseif ($null -ne $observation.runtimeBinding) {throw 'Registered repair runtime cannot fall back to legacy preparation.'}
}
