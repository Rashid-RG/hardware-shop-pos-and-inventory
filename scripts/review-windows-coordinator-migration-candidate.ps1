# Development-only read-only candidate observation. No support payload execution.
param([Parameter(Mandatory=$true)][string]$Version,[Parameter(Mandatory=$true)][string]$SupportDirectory,[switch]$AcceptanceOnly)
$ErrorActionPreference='Stop'
if ($Version -cnotmatch '^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$') {throw 'Only a corrected 1.0.15 or later 1.0.x candidate is eligible in this review.'}
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
. (Join-Path $PSScriptRoot 'windows-compatibility-images.ps1')
$state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$registration=Join-Path $state 'runtime-registration.json'
$mutex=New-Object Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
try {
 try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned launcher mutex requires review.'}
 if (-not $owned) {throw 'Another maintenance operation is active.'}
 $base=(@(& (Join-Path $PSScriptRoot 'review-windows-coordinator-migration-base.ps1')) -join [Environment]::NewLine)|ConvertFrom-Json
 if ($base.originalIdentityVerified -ne $true -or $base.activationAllowed -ne $false) {throw 'Original review failed.'}
 $original=(Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json).project
 $candidate=Join-Path (Join-Path $state 'prepared-releases') $Version
 $SupportDirectory=[IO.Path]::GetFullPath($SupportDirectory)
 Assert-ArsPlainPath $SupportDirectory
 Assert-ArsPlainPath $candidate
 . (Join-Path $original 'scripts\windows-installed-release-review.ps1')
 $boundFiles=@($registration,(Join-Path $state 'installation-identity.json'),(Join-Path $control 'database-binding.json'),(Join-Path $state 'release-signing-public.pem'),(Join-Path $state 'release-feed-url.txt'),(Join-Path $state 'runtime\.env.local'),(Join-Path $candidate '.ars-release-manifest.json'),(Join-Path $candidate '.ars-release-manifest.sig'),(Join-Path $candidate '.ars-release.zip'),(Join-Path $candidate '.ars-prepared-fingerprint.json'),(Join-Path $candidate 'scripts\windows-compatibility-images.ps1'))
 function Observe-BindingHashes {
  $result=[ordered]@{}
  foreach ($file in $boundFiles) {Assert-ArsPlainPath $file;$result[$file]=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
  return ($result|ConvertTo-Json -Compress)
 }
 $before=Observe-BindingHashes
 $review=Get-ArsInstalledReleaseReview $candidate $Version 'candidate' $state
 $manifest=Get-Content -LiteralPath (Join-Path $candidate '.ars-release-manifest.json') -Raw|ConvertFrom-Json
 $candidateObservation=[ordered]@{schema=$review.schema;version=$review.version;provenance=$review.provenance;activationAllowed=$review.activationAllowed;digest=$review.digest;serverDigest=$review.serverDigest;archiveDigest=$manifest.sha256;sourceCommit=$manifest.commit;executorDigest=(Get-FileHash -LiteralPath (Join-Path $candidate 'scripts\windows-compatibility-images.ps1') -Algorithm SHA256).Hash.ToLowerInvariant()}
 $node=Resolve-ArsPlainNodeExecutable
 $entry=Join-Path $PSScriptRoot 'windows-coordinator-migration-bound-review.mjs'
 $evidence=[ordered]@{base=$base;candidate=$candidateObservation}|ConvertTo-Json -Depth 8 -Compress
 $arguments=@($entry,$SupportDirectory,$evidence)
 if ($AcceptanceOnly) {$arguments+='--scoped-acceptance'}
 $result=@(Invoke-ArsCompatibilityNative $node $arguments)
 if ($result.Count -ne 1) {throw 'Invalid bound observation output.'}
 $observation=$result[0]|ConvertFrom-Json
 if ($AcceptanceOnly) {if ($observation.acceptanceOnly -ne $true -or $observation.scopedOfferVerified -ne $true -or $observation.currentOfferVerified -ne $false) {throw 'Scoped signed offer required.'}} elseif ($observation.currentOfferVerified -ne $true -or $observation.acceptanceOnly) {throw 'Registered signed offer required.'}
 if ($observation.kind -cne 'windows-coordinator-migration-bound-review' -or $observation.candidateVersion -cne $Version -or $observation.candidateDigest -cne $review.digest -or $observation.executionAllowed -ne $false -or $observation.migrationAllowed -ne $false -or $observation.activationAllowed -ne $false) {throw 'Invalid migration review result.'}
 if ((Observe-BindingHashes) -cne $before) {throw 'Migration evidence changed.'}
 $probe=@(Invoke-ArsCompatibilityNative $node @('--input-type=module','-e',"import {pathToFileURL} from 'node:url'; import {join} from 'node:path'; const root=process.argv[1]; const {installedStartupLocations}=await import(pathToFileURL(join(root,'scripts','installed-startup-evidence.mjs'))); const {assertFreshCoordinatorPreflight}=await import(pathToFileURL(join(root,'scripts','installed-coordinator-preflight.mjs'))); await assertFreshCoordinatorPreflight(installedStartupLocations()); console.log('ARS_MIGRATION_BASE_PREFLIGHT');",$original))
 if ($probe.Count -ne 1 -or $probe[0] -cne 'ARS_MIGRATION_BASE_PREFLIGHT') {throw 'Original coordinator preflight changed.'}
 $result[0]
} finally {
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
