# Read-only offline recovery authentication. Never creates or removes holds.
param([Parameter(Mandatory=$true)][string]$RecoveryId,[Parameter(Mandatory=$true)][string]$SupportDirectory)
$ErrorActionPreference='Stop'
if ($RecoveryId -cnotmatch '^[a-f0-9]{32}$') {throw 'Exact recovery ID required.'}
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
. (Join-Path $PSScriptRoot 'windows-compatibility-images.ps1')
$state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$folder=Join-Path (Join-Path $state 'installed-update-recovery') $RecoveryId
$registration=Join-Path $state 'runtime-registration.json'
$holdPath=Join-Path $control 'installed-update-pending.json'
$savedPath=Join-Path $folder 'orchestration.json'
$trust=Join-Path $state 'release-signing-public.pem'
foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID','ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH')) {
 if ([Environment]::GetEnvironmentVariable($key,'Process')) {throw 'Custom runtime or Docker environment requires review.'}
}
$mutex=New-Object Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
try {
 try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned launcher mutex requires separate recovery review.'}
 if (-not $owned) {throw 'Another maintenance operation is active.'}
 function Read-Record([string]$path) {
  Assert-ArsPlainPath $path
  $item=Get-Item -LiteralPath $path -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid retained recovery evidence.'}
  Get-Content -LiteralPath $path -Raw|ConvertFrom-Json
 }
 $files=@($registration,(Join-Path $state 'installation-identity.json'),(Join-Path $control 'database-binding.json'),(Join-Path $state 'runtime\.env.local'),$holdPath,$savedPath,$trust)
 function Observe-Hashes {
  $result=[ordered]@{}
  foreach ($path in $files) {Assert-ArsPlainPath $path;$result[$path]=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash}
  return ($result|ConvertTo-Json -Compress)
 }
 $before=Observe-Hashes
 $r=Read-Record $registration
 $hold=Read-Record $holdPath
 $saved=Read-Record $savedPath
 if ($r.project -isnot [string] -or $r.project -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($r.project) -ine $r.project -or $hold.schema -ne 1 -or $hold.kind -cne 'installed-update-pending' -or $hold.id -cne $RecoveryId -or $hold.activationAllowed -isnot [bool] -or $hold.activationAllowed -or $saved.schema -ne 1 -or $saved.id -cne $RecoveryId -or $saved.activationAllowed -isnot [bool] -or $saved.activationAllowed -or $saved.previous.project -ine $r.project -or $saved.previous.version -cne '1.0.12' -or $saved.candidate.version -cnotmatch '^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$' -or $saved.migrationBinding.kind -cne 'windows-coordinator-migration-transaction') {throw 'Exact retained migration required.'}
 $original=$r.project
 $version=$saved.candidate.version
 $candidate=Join-Path (Join-Path $state 'prepared-releases') $version
 if ($saved.candidate.project -ine $candidate -or $saved.previous.digest -cne $hold.previous -or $saved.candidate.digest -cne $hold.candidate) {throw 'Retained migration pair differs.'}
 $runtime=Get-ArsRegisteredPermanentRuntime $original $state
 $identity=Review-ArsInstallationIdentity $original $state
 if ($identity.installationIdentityMatched -ne $true) {throw 'Original identity not verified.'}
 $originalTrust=Join-Path $original 'release-trust\release-signing-public.pem'
 Assert-ArsPlainPath $originalTrust
 if ((Get-FileHash -LiteralPath $originalTrust).Hash -cne (Get-FileHash -LiteralPath $trust).Hash) {throw 'Registered publisher trust differs.'}
 $pem=Get-Content -LiteralPath $trust -Raw
 if ($pem -notmatch '\A-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PUBLIC KEY-----\s*\z') {throw 'Publisher key invalid.'}
 $sha=[Security.Cryptography.SHA256]::Create()
 try {$pin=[BitConverter]::ToString($sha.ComputeHash([Convert]::FromBase64String($Matches[1]))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
 if ($pin -cne '5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6') {throw 'Publisher pin mismatch.'}
 . (Join-Path $original 'scripts\windows-installed-release-review.ps1')
 $candidateFiles=@('.ars-release-manifest.json','.ars-release-manifest.sig','.ars-release.zip','.ars-prepared-fingerprint.json','scripts\windows-compatibility-images.ps1')
 foreach ($name in $candidateFiles) {$files+=Join-Path $candidate $name}
 $candidateBefore=Observe-Hashes
 $previous=Get-ArsInstalledReleaseReview $original '1.0.12' 'previous' $state
 $next=Get-ArsInstalledReleaseReview $candidate $version 'candidate' $state
 $manifest=Read-Record (Join-Path $candidate '.ars-release-manifest.json')
 $next['archiveDigest']=$manifest.sha256
 $next['sourceCommit']=$manifest.commit
 $next['executorDigest']=(Get-FileHash -LiteralPath (Join-Path $candidate 'scripts\windows-compatibility-images.ps1')).Hash.ToLowerInvariant()
 $db=Read-Record (Join-Path $control 'database-binding.json')
 foreach ($key in @('database','databaseOid','systemIdentifier')) {if ($db.$key -cne $saved.database.$key) {throw 'Retained database binding differs.'}}
 $oldRuntime=$env:ARS_RUNTIME_ROOT
 try {
  $env:ARS_RUNTIME_ROOT=$runtime
  $binding=(@(& (Join-Path $original 'scripts\windows-database-binding.ps1')) -join [Environment]::NewLine)|ConvertFrom-Json
  if ($binding.schema -ne 1 -or $binding.bindingMatched -ne $true -or $binding.activationAllowed -ne $false) {throw 'Registered database not verified.'}
 } finally {$env:ARS_RUNTIME_ROOT=$oldRuntime}
 $node=Resolve-ArsPlainNodeExecutable
 $SupportDirectory=[IO.Path]::GetFullPath($SupportDirectory)
 $evidence=[ordered]@{id=$RecoveryId;hold=$hold;saved=$saved;previous=$previous;candidate=$next}|ConvertTo-Json -Depth 12 -Compress
 $result=@(Invoke-ArsCompatibilityNative $node @((Join-Path $PSScriptRoot 'windows-coordinator-migration-recovery-review-entry.mjs'),$SupportDirectory,$evidence))
 if ($result.Count -ne 1) {throw 'Invalid migration recovery review response.'}
 $observation=$result[0]|ConvertFrom-Json
 if ($observation.kind -cne 'windows-coordinator-migration-recovery-toolkit-review' -or $observation.id -cne $RecoveryId -or $observation.candidateDigest -cne $next.digest -or $observation.retainedToolkitVerified -ne $true -or $observation.activationAllowed -ne $false -or $observation.executionAllowed -ne $false -or $observation.migrationAllowed -ne $false) {throw 'Unexpected recovery toolkit review.'}
 if ((Observe-Hashes) -cne $candidateBefore -or (Get-ArsRegisteredPermanentRuntime $original $state) -ine $runtime) {throw 'Recovery evidence changed during review.'}
 # Verify the initial binding again, without relying on running POS readiness.
 $files=$files[0..6]
 if ((Observe-Hashes) -cne $before) {throw 'Original recovery evidence changed.'}
 $result[0]
} finally {
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
