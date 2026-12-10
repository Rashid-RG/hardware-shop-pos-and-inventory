# Restricted signed replacement executor preparation. Never stops the POS,
# creates an update hold, chooses a release, or grants activation.
param([Parameter(Mandatory=$true)][string]$Version,
      [Parameter(Mandatory=$true)][string]$SupportDirectory,
      [switch]$Prepare,[string]$Confirmation,[switch]$AcceptanceOnly)
$ErrorActionPreference='Stop'
if ($Version -cnotmatch '^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$') {throw 'Unsupported migration candidate.'}
if ($Prepare -and $Confirmation -cne 'PREPARE SIGNED COMPATIBILITY IMAGES') {throw 'Explicit isolated preparation approval required.'}
if (-not $Prepare -and $Confirmation) {throw 'Unexpected preparation approval.'}
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
. (Join-Path $PSScriptRoot 'windows-compatibility-images.ps1')
$state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$registration=Join-Path $state 'runtime-registration.json'
$mutex=New-Object Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
try {
 try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned launcher mutex requires recovery review.'}
 if (-not $owned) {throw 'Another maintenance operation is active.'}
 # Both reviews reenter the same mutex on this thread. Only the observation,
 # not the support bundle, is executed at this point.
 $bound=(@(& (Join-Path $PSScriptRoot 'review-windows-coordinator-migration-candidate.ps1') -Version $Version -SupportDirectory $SupportDirectory -AcceptanceOnly:$AcceptanceOnly) -join [Environment]::NewLine)|ConvertFrom-Json
 if ($bound.kind -cne 'windows-coordinator-migration-bound-review' -or $bound.candidateVerified -ne $true -or ($AcceptanceOnly -and ($bound.acceptanceOnly -ne $true -or $bound.scopedOfferVerified -ne $true -or $bound.currentOfferVerified -ne $false)) -or (-not $AcceptanceOnly -and ($bound.currentOfferVerified -ne $true -or $bound.acceptanceOnly)) -or $bound.executionAllowed -ne $false -or $bound.migrationAllowed -ne $false -or $bound.activationAllowed -ne $false) {throw 'Exact non-authorizing candidate review required.'}
 $original=(Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json).project
 $candidate=Join-Path (Join-Path $state 'prepared-releases') $Version
 . (Join-Path $original 'scripts\windows-installed-release-review.ps1')
 $previous=Get-ArsInstalledReleaseReview $original '1.0.12' 'previous' $state
 $next=Get-ArsInstalledReleaseReview $candidate $Version 'candidate' $state
 if ($next.digest -cne $bound.candidateDigest -or $next.serverDigest -cne $bound.candidateServerDigest) {throw 'Candidate changed after migration review.'}
 $executor=Join-Path $candidate 'scripts\windows-compatibility-images.ps1'
 Assert-ArsPlainPath $executor
 # Lock the authenticated file against replacement/writes during use.
 # The candidate copy (not the externally supplied support file) is the
 # independently reviewed publisher-signed source.
 $file=[IO.File]::Open($executor,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
 try {
  $sha=[Security.Cryptography.SHA256]::Create()
  try {$digest=[BitConverter]::ToString($sha.ComputeHash($file)).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
  if ($digest -cne $bound.payloadDigest) {throw 'Signed executor changed.'}
  # Keep the original release reviewer as the independent trust root. The
  # executor is run in its own signed script directory, not the old install.
  # Its existing Get-ArsCompatibilityImages routine independently reviews
  # both release descriptors and creates receipts exclusively.
  . $executor
  $images=Get-ArsCompatibilityImages $previous $next ([bool]$Prepare) $state
  if ($images.previous -cnotmatch '^sha256:[a-f0-9]{64}$' -or $images.candidate -cnotmatch '^sha256:[a-f0-9]{64}$') {throw 'Immutable dependency image identities required.'}
  $node=Resolve-ArsPlainNodeExecutable
  $probe=@(Invoke-ArsCompatibilityNative $node @('--input-type=module','-e',"import {pathToFileURL} from 'node:url'; import {join} from 'node:path'; const root=process.argv[1]; const {installedStartupLocations}=await import(pathToFileURL(join(root,'scripts','installed-startup-evidence.mjs'))); const {assertFreshCoordinatorPreflight}=await import(pathToFileURL(join(root,'scripts','installed-coordinator-preflight.mjs'))); await assertFreshCoordinatorPreflight(installedStartupLocations()); console.log('ARS_MIGRATION_BASE_PREFLIGHT');",$original))
  if ($probe.Count -ne 1 -or $probe[0] -cne 'ARS_MIGRATION_BASE_PREFLIGHT') {throw 'Original preflight changed during preparation.'}
  $ready=Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/ready' -TimeoutSec 10
  if ($ready.ok -ne $true -or $ready.operationalReady -ne $true -or $ready.businessTrafficAllowed -ne $true -or $ready.buildVersion -cne '1.0.12') {throw 'Original operational readiness changed.'}
  [ordered]@{schema=1;kind='windows-coordinator-migration-image-preparation';candidateVersion=$Version;previousDigest=$previous.digest;candidateDigest=$next.digest;previousImage=$images.previous;candidateImage=$images.candidate;prepared=[bool]$Prepare;operationalReady=$true;migrationAllowed=$false;activationAllowed=$false}|ConvertTo-Json -Compress
 } finally {$file.Dispose()}
} finally {
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
