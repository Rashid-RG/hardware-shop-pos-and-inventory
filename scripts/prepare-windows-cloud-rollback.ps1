# Internal protected rollback preparation. Requires an ordinary verified shutdown.
# Never starts the POS, restores operational data, or cancels the maintenance hold.
param(
 [Parameter(Mandatory=$true)][string]$Stem,
 [Parameter(Mandatory=$true)][string]$CopyId,
 [Parameter(Mandatory=$true)][string]$DrillId,
 [Parameter(Mandatory=$true)][string]$Confirmation,
 [string]$RequestId='',
 [string]$RequestDigest=''
)
$ErrorActionPreference='Stop'
if ($Confirmation -cnotin @('PREPARE PROTECTED CLOUD ROLLBACK','STAGE VERIFIED CLOUD CANDIDATE')) {throw 'Explicit protected recovery preparation approval required.'}
$stageCandidate=$Confirmation -ceq 'STAGE VERIFIED CLOUD CANDIDATE'
$uuid='^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
if ($RequestId -and (-not $stageCandidate -or $RequestId -cnotmatch $uuid)) {throw 'Invalid protected maintenance request.'}
if (($RequestId -and $RequestDigest -cnotmatch '^[a-f0-9]{64}$') -or (-not $RequestId -and $RequestDigest)) {throw 'Exact reviewed request digest required.'}
if ($CopyId -cnotmatch $uuid -or $DrillId -cnotmatch $uuid -or $Stem -cnotmatch '^ars-[A-Za-z0-9_-]+-with-uploads$') {throw 'Invalid tested cloud copy.'}
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
. (Join-Path $PSScriptRoot 'windows-runtime-paths.ps1')
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
try {
 try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned launcher operation; review maintenance before retrying.'}
 if (-not $owned) {throw 'Another startup or maintenance operation is active.'}
 # The supervisor remains in the original installation. The shutdown
 # proof belongs to the selected, authorized application release.
 $project=$root
 $pointer=Join-Path $control 'installed-selected-release.json'
 $receipt=Join-Path $control 'installed-operational-release.json'
 if ((Test-Path -LiteralPath $pointer) -ne (Test-Path -LiteralPath $receipt)) {throw 'Incomplete selected release authorization.'}
 if (Test-Path -LiteralPath $pointer) {
  foreach ($file in @($pointer,$receipt)) {
   Assert-ArsAdapterPlainPath $file
   $item=Get-Item -LiteralPath $file -Force
   if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid selected release evidence.'}
  }
  $selected=Get-Content -LiteralPath $pointer -Raw|ConvertFrom-Json
  $authorized=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
  if ($selected.kind -cne 'installed-release-pointer' -or $selected.activationAllowed -ne $false -or $authorized.kind -cne 'installed-cold-restart-authorization' -or $authorized.activationAllowed -ne $false -or $selected.project -ine $authorized.release.project -or $selected.version -cne $authorized.release.version -or $selected.serverDigest -cne $authorized.release.serverDigest -or $selected.digest -cne $authorized.release.digest) {throw 'Selected recovery release differs.'}
  if ($selected.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$' -or ($selected.project -ine $root -and $selected.project -ine (Join-Path (Join-Path $state 'prepared-releases') $selected.version))) {throw 'Invalid selected recovery project.'}
  $project=$selected.project
 }
 $binding=Get-ArsInstalledLifecycleBinding $project $control
 Assert-ArsAdapterDefaultControl $binding
 $maintenanceDigest=Assert-ArsPreActivationCancellation $binding
 if (Test-Path Env:ARS_RUNTIME_ROOT) {throw 'Unexpected runtime override.'}
 $runtime=Get-ArsWindowsBackupRuntimeRoot $root -ProtectedMaintenance
 $config=Join-Path $runtime '.env.local'
 Assert-ArsAdapterPlainPath $config
 $configDigest=(Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash
 $parent=Join-Path $state 'cloud-recovery-rollback'
 if (-not (Test-Path -LiteralPath $parent)) {New-Item -ItemType Directory -Path $parent | Out-Null}
 Assert-ArsAdapterPlainPath $parent
 $folder=Join-Path $parent ([guid]::NewGuid().ToString('D'))
 New-Item -ItemType Directory -Path $folder | Out-Null
 Assert-ArsAdapterPlainPath $folder
 $arguments=@($folder,$maintenanceDigest,$configDigest,$Stem,$CopyId,$DrillId)
 if ($stageCandidate) {$arguments+= 'stage-verified-candidate';if ($RequestId) {$arguments+=$RequestId;$arguments+=$RequestDigest}}
 $result=@(& node (Join-Path $PSScriptRoot 'windows-installed-cloud-rollback.mjs') @arguments)
 if ($LASTEXITCODE -ne 0) {throw 'Protected rollback preparation failed; retained files must not be removed.'}
 $records=@($result | Where-Object {$_ -is [string] -and $_.StartsWith('ARS_CLOUD_ROLLBACK=')})
 if ($records.Count -ne 1) {throw 'Unique rollback observation required.'}
 $record=$records[0].Substring('ARS_CLOUD_ROLLBACK='.Length)|ConvertFrom-Json
 if ($record.kind -cne 'cloud-recovery-protected-rollback-observation' -or $record.copyId -cne $CopyId -or $record.drillId -cne $DrillId -or $record.stem -cne $Stem -or $record.maintenanceDigest -cne $maintenanceDigest -or $record.configDigest -cne $configDigest -or $record.sharedProtectionScopeObserved -ne $true -or $record.allPublicTablesMatched -ne $true -or $record.operationalRecoveryAuthorized -ne $false -or $record.finalRollbackBackupVerified -ne $false -or $record.continuousExclusionVerified -ne $false) {throw 'Invalid non-authorizing rollback observation.'}
 if ((Assert-ArsPreActivationCancellation $binding) -cne $maintenanceDigest -or (Get-ArsWindowsBackupRuntimeRoot $root -ProtectedMaintenance) -ine $runtime -or (Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash -cne $configDigest) {throw 'Maintenance or registered runtime changed.'}
 if ($stageCandidate) {
  if ($record.candidateStaged -ne $true -or $record.registrationPairRetained -ne $true -or $record.startupAllowed -ne $false -or $record.candidateDatabaseOid -cnotmatch '^[1-9][0-9]{0,9}$') {throw 'Candidate staging observation incomplete.'}
  $handoff=Join-Path $folder 'cloud-candidate-handoff.json'
  Assert-ArsAdapterPlainPath $handoff
  $prepared=Get-Content -LiteralPath $handoff -Raw | ConvertFrom-Json
  if ($prepared.kind -cne 'windows-cloud-prepared-candidate' -or $prepared.recoveryId -cne (Split-Path -Leaf $folder) -or $prepared.copyId -cne $CopyId -or $prepared.drillId -cne $DrillId -or $prepared.candidateDatabaseOid -cne $record.candidateDatabaseOid -or $prepared.connectionsDisabled -ne $true -or $prepared.originalPreserved -ne $true -or $prepared.startupAllowed -ne $false -or $prepared.operationalRecoveryAuthorized -ne $false) {throw 'Candidate handoff observation differs.'}
  if ($RequestId -and ($prepared.maintenanceRequestId -cne $RequestId -or $prepared.maintenanceRequestDigest -cnotmatch '^[a-f0-9]{64}$' -or $prepared.maintenanceRequestDigest -cne $RequestDigest)) {throw 'Prepared maintenance request differs.'}
  Write-Host 'Verified candidate and original registration retained. Operational activation remains disabled.'
 }
 Write-Output ('ARS_CLOUD_ROLLBACK_FOLDER='+$folder)
 Write-Host 'Protected rollback observation retained. Maintenance remains active; operational restoration is not authorized.'
} finally {
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
