# Explicitly approved, resumable installed update preparation. No live activation.
param([Parameter(Mandatory=$true)][string]$RecoveryId,[Parameter(Mandatory=$true)][string]$Confirmation)
$ErrorActionPreference='Stop'
if ($Confirmation -cne 'PREPARE PROTECTED UPDATE' -or $RecoveryId -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$') {throw 'Explicit update preparation approval required.'}
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
. (Join-Path $PSScriptRoot 'windows-atomic-switch.ps1')
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$folder=Join-Path (Join-Path $state 'update-recovery') $RecoveryId
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owns=$false
function Invoke-Json([string]$Helper,[hashtable]$Arguments) {
 $path=Join-Path $PSScriptRoot $Helper
 Assert-ArsAdapterPlainPath $path
 $raw=@(& $path @Arguments)
 ($raw -join [Environment]::NewLine)|ConvertFrom-Json
}
function Get-DependencyImage([string]$Project) {
 # Only manifests enter the build context: no live credentials, uploads,
 # backups, database data or application source are sent to Docker.
 $work=Join-Path ([IO.Path]::GetTempPath()) ('ars-update-dependencies-'+[guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($work)
 try {
  $hashes=@{}
  foreach ($name in @('package.json','package-lock.json')) {
   $source=Join-Path $Project $name
   Assert-ArsAdapterPlainPath $source
   $hashes[$name]=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
   Copy-Item -LiteralPath $source -Destination (Join-Path $work $name)
   if ((Get-FileHash -LiteralPath (Join-Path $work $name)).Hash -cne $hashes[$name]) {throw 'Dependency manifest copy mismatch.'}
  }
  $lockHash=$hashes['package-lock.json'].ToLowerInvariant()
  $iid=Join-Path $work 'image-id'
  $definition=@('FROM node:22-bookworm-slim','WORKDIR /app','COPY package.json package-lock.json ./','RUN npm ci --include=dev',('LABEL com.rsnextward.ars-lock-sha256='+$lockHash)) -join [Environment]::NewLine
  [IO.File]::WriteAllText((Join-Path $work 'Dockerfile'),$definition)
  & docker build --iidfile $iid $work | Out-Host
  if ($LASTEXITCODE -ne 0) {throw 'Compatibility dependency image build failed.'}
  $image=(Get-Content -LiteralPath $iid -Raw).Trim()
  if ($image -cnotmatch '^sha256:[a-f0-9]{64}$') {throw 'Immutable dependency image ID unavailable.'}
  foreach ($name in $hashes.Keys) {if ((Get-FileHash -LiteralPath (Join-Path $Project $name)).Hash -cne $hashes[$name]) {throw 'Release manifest changed during build.'}}
  return $image
 } finally {Remove-Item -LiteralPath $work -Recurse -Force}
}
try {
 try {$owns=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owns=$true;throw 'Interrupted preparation. Review retained evidence first.'}
 if (-not $owns) {throw 'Another maintenance operation is active.'}
 foreach ($path in @($root,$state,$control,$folder)) {Assert-ArsAdapterPlainPath $path}
 $binding=Get-ArsInstalledLifecycleBinding $root $control
 Assert-ArsAdapterDefaultControl $binding
 $null=Assert-ArsInstalledLifecycleStopped $binding
 $meta=Read-ArsSwitchSnapshot (Join-Path $folder 'recovery.json')
 $m=$meta.record
 if ($m.schema -ne 1 -or $m.previousProject -ine $root -or $m.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$' -or -not $RecoveryId.StartsWith($m.version+'-',[StringComparison]::Ordinal) -or $m.activationApproved -isnot [bool] -or $m.activationApproved -or $m.managedShutdownVerified -ne $true) {throw 'Verified final recovery archive required.'}
 $receipt=Read-ArsSwitchSnapshot (Join-Path $folder 'protected-final-backup.json')
 if ($receipt.digest -cne $m.protectedReceiptSha256 -or $receipt.record.backupSetVerified -ne $true -or $receipt.record.kind -cne 'windows-protected-final-backup' -or $receipt.record.activationAllowed -ne $false) {throw 'Protected backup receipt required.'}
 $candidate=Join-Path (Join-Path $state 'prepared-releases') $m.version
 if ((Assert-ArsPreparedFingerprint $candidate).digest -cne $m.preparedDigest) {throw 'Candidate release changed.'}
 $intentPath=Join-Path $control 'runtime-switch-intent.json'
 $proposalPath=Join-Path $control 'runtime-activation-proposal.json'
 $runtime=Join-Path $state 'runtime-prepared'
 # On retry, never overwrite a prior archive, proposal, intent or runtime.
 # The existing independent verifiers reject stale or incomplete records.
 if (Test-Path -LiteralPath $intentPath) {
  $prior=Get-ArsArchivedSwitchReview $control (Join-Path $state 'update-recovery')
  $intent=(Read-ArsSwitchSnapshot $intentPath).record
  if ($intent.binding.recoveryId -cne $RecoveryId -or (-not $prior.canCancelPreparedIntent -and -not $prior.canResumePreparation)) {throw 'Unresolved archived switch transaction. Use recovery review.'}
 }
 foreach ($key in @('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH')) {if ([Environment]::GetEnvironmentVariable($key,'Process')) {throw 'Custom Docker connection is unsupported.'}}
 $endpoint=@(& docker context inspect --format '{{.Endpoints.docker.Host}}')
 if ($LASTEXITCODE -ne 0 -or $endpoint.Count -ne 1 -or $endpoint[0] -notin @('npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine')) {throw 'Local Docker engine required.'}
 Write-Output 'ARS_PREPARATION_STAGE=runtime'
 if (-not (Test-Path -LiteralPath $runtime)) {& (Join-Path $PSScriptRoot 'prepare-windows-runtime-storage.ps1') -Confirmation 'COPY RUNTIME' | Out-Host}
 $inventory=Invoke-Json 'plan-windows-runtime-integration.ps1' @{}
 if ($inventory.inventoryMatched -ne $true -or $inventory.activationAllowed -ne $false) {throw 'Runtime inventory verification failed.'}
 Write-Output 'ARS_PREPARATION_STAGE=database'
 if (-not (Test-Path -LiteralPath (Join-Path $control 'database-binding.json'))) {& (Join-Path $PSScriptRoot 'windows-database-binding.ps1') -Register -Confirmation 'REGISTER DATABASE' | Out-Host}
 $db=Invoke-Json 'windows-database-binding.ps1' @{}
 if ($db.bindingMatched -ne $true -or $db.activationAllowed -ne $false) {throw 'Database identity verification failed.'}
 Write-Output 'ARS_PREPARATION_STAGE=compatibility'
 $rollbackPath=Join-Path $folder 'rollback-compatibility-rehearsal.json'
 if (-not (Test-Path -LiteralPath $rollbackPath)) {
  $candidateImage=Get-DependencyImage $candidate
  $previousImage=Get-DependencyImage $root
  & (Join-Path $PSScriptRoot 'rehearse-windows-update-container.ps1') -RecoveryId $RecoveryId -CandidateStartup -PreviousVersion -DependencyImage $candidateImage -PreviousDependencyImage $previousImage -Confirmation 'OFFLINE RESTORE' | Out-Host
 }
 $plan=Invoke-Json 'plan-windows-update-switch.ps1' @{RecoveryId=$RecoveryId}
 if ($plan.evidenceMatched -ne $true -or $plan.activationAllowed -ne $false) {throw 'Rollback compatibility verification failed.'}
 Write-Output 'ARS_PREPARATION_STAGE=proposal'
 if (-not (Test-Path -LiteralPath $proposalPath)) {$null=Invoke-Json 'prepare-windows-runtime-activation.ps1' @{RecoveryId=$RecoveryId;Confirmation='PREPARE RUNTIME ACTIVATION'}}
 $proposal=Invoke-Json 'prepare-windows-runtime-activation.ps1' @{RecoveryId=$RecoveryId;Verify=$true}
 if ($proposal.proposalMatched -ne $true -or $proposal.activationAllowed -ne $false) {throw 'Proposal verification failed.'}
 if (-not (Test-Path -LiteralPath $intentPath)) {$null=Invoke-Json 'prepare-windows-switch-intent.ps1' @{RecoveryId=$RecoveryId;Confirmation='RETAIN SWITCH INTENT'}}
 Write-Output 'ARS_PREPARATION_STAGE=protected-review'
 $review=Invoke-Json 'prepare-windows-switch-intent.ps1' @{RecoveryId=$RecoveryId;Verify=$true;ProtectedReview=$true}
 $archived=Get-ArsArchivedSwitchReview $control (Join-Path $state 'update-recovery')
 if ($review.intentMatched -ne $true -or $review.protectedReview.transaction.phase -cne 'prepared' -or $archived.historyVerified -ne $true -or $archived.phase -cne 'prepared' -or $archived.journalDigest -cne $review.protectedReview.transaction.journalDigest -or $archived.intentDigest -cne $review.intentDigest -or $review.activationAllowed -ne $false) {throw 'Protected archive verification failed.'}
 if ((Read-ArsSwitchSnapshot (Join-Path $folder 'recovery.json')).digest -cne $meta.digest) {throw 'Final recovery record changed.'}
 $null=Assert-ArsInstalledLifecycleStopped $binding
 Write-Output ('ARS_PREPARATION_COMPLETE='+$RecoveryId)
} finally {
 if ($owns) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
