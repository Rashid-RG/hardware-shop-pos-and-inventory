# Development support observation only. No migration or release activation.
# The original installation remains the trust and lifecycle root.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
. (Join-Path $PSScriptRoot 'windows-compatibility-images.ps1')
$state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$registration=Join-Path $state 'runtime-registration.json'
$identity=Join-Path $state 'installation-identity.json'
$binding=Join-Path $control 'database-binding.json'
$trust=Join-Path $state 'release-signing-public.pem'
foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID','ARS_RUNTIME_ROOT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH')) {
 if ([Environment]::GetEnvironmentVariable($key,'Process')) {throw 'Custom runtime or Docker environment requires review.'}
}
$mutex=New-Object Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
try {
 try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned launcher mutex requires recovery review.'}
 if (-not $owned) {throw 'Another maintenance operation is active.'}
 foreach ($file in @($registration,$identity,$binding,$trust)) {
  Assert-ArsPlainPath $file
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid registered migration evidence.'}
 }
 $r=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
 if ($r.project -isnot [string] -or $r.project -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($r.project) -ine $r.project) {throw 'Invalid original project path.'}
 $original=$r.project
 Assert-ArsPlainPath $original
 $runtime=Get-ArsRegisteredPermanentRuntime $original $state
 $config=Join-Path $runtime '.env.local'
 $manifest=Join-Path $original 'PILOT-FILES.json'
 $package=Join-Path $original 'package.json'
 $originalTrust=Join-Path $original 'release-trust\release-signing-public.pem'
 $files=@($registration,$identity,$binding,$trust,$config,$manifest,$package,$originalTrust)
 function Observe-Hashes {
  $values=[ordered]@{}
  foreach ($file in $files) {Assert-ArsPlainPath $file;$values[$file]=Get-ArsIdentityFileHash $file}
  return ($values|ConvertTo-Json -Compress)
 }
 $before=Observe-Hashes
 if ((Get-Content -LiteralPath $package -Raw|ConvertFrom-Json).version -cne '1.0.12') {throw 'This initial migration review supports only original version 1.0.12.'}
 if ((Get-ArsIdentityFileHash $trust) -cne (Get-ArsIdentityFileHash $originalTrust)) {throw 'Registered publisher key differs from original package.'}
 $pem=Get-Content -LiteralPath $trust -Raw
 if ($pem -notmatch '\A-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PUBLIC KEY-----\s*\z') {throw 'Invalid registered publisher key.'}
 $sha=[Security.Cryptography.SHA256]::Create()
 try {$keyDigest=[BitConverter]::ToString($sha.ComputeHash([Convert]::FromBase64String($Matches[1]))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
 if ($keyDigest -cne '5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6') {throw 'Publisher key fingerprint mismatch.'}
 # Authenticate the original before invoking its read-only tools.
 $review=Review-ArsInstallationIdentity $original $state
 if ($review.installationIdentityMatched -ne $true) {throw 'Original application identity not verified.'}
 foreach ($name in @('installed-selected-release.json','installed-operational-release.json','coordinator-migration-pending.json')) {
  if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Existing release selection or migration requires separate review.'}
 }
 $node=Resolve-ArsPlainNodeExecutable
 Push-Location -LiteralPath $original
 try {
  $probe=@(Invoke-ArsCompatibilityNative $node @('--input-type=module','-e',"import {pathToFileURL} from 'node:url'; import {join} from 'node:path'; const root=process.argv[1]; const {installedStartupLocations}=await import(pathToFileURL(join(root,'scripts','installed-startup-evidence.mjs'))); const {assertFreshCoordinatorPreflight}=await import(pathToFileURL(join(root,'scripts','installed-coordinator-preflight.mjs'))); await assertFreshCoordinatorPreflight(installedStartupLocations()); console.log('ARS_MIGRATION_BASE_PREFLIGHT');",$original))
  if ($probe.Count -ne 1 -or $probe[0] -cne 'ARS_MIGRATION_BASE_PREFLIGHT') {throw 'Original coordinator preflight failed.'}
  $cap=@(Invoke-ArsCompatibilityNative $node @((Join-Path $original 'scripts\installed-coordinator-entry.mjs'),'--capabilities'))
  if ($cap.Count -ne 1) {throw 'Original capability output invalid.'}
  $capability=$cap[0]|ConvertFrom-Json
  if ($capability.schema -ne 1 -or $capability.type -cne 'capabilities' -or $capability.installationEnabled -isnot [bool] -or -not $capability.installationEnabled) {throw 'Original coordinator policy does not permit installed operations.'}
  # Original read-only binding check acquires the same mutex reentrantly.
  $db=(@(& (Join-Path $original 'scripts\windows-database-binding.ps1')) -join [Environment]::NewLine)|ConvertFrom-Json
  if ($db.schema -ne 1 -or $db.bindingMatched -ne $true -or $db.activationAllowed -isnot [bool] -or $db.activationAllowed) {throw 'Original database binding not verified.'}
 } finally {Pop-Location}
 if ((Observe-Hashes) -cne $before -or (Get-ArsRegisteredPermanentRuntime $original $state) -ine $runtime) {throw 'Original evidence changed during migration review.'}
 $ready=Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/ready' -TimeoutSec 10
 if ($ready.ok -ne $true -or $ready.operationalReady -ne $true -or $ready.businessTrafficAllowed -ne $true -or $ready.buildVersion -cne '1.0.12' -or $ready.database -cne 'reachable') {throw 'Original live readiness not verified.'}
 [ordered]@{schema=1;kind='windows-coordinator-migration-base-review';originalVersion='1.0.12';originalIdentityVerified=$true;publisherTrustVerified=$true;databaseBindingVerified=$true;preflightPassed=$true;operationalReady=$true;candidateVerified=$false;migrationAllowed=$false;activationAllowed=$false}|ConvertTo-Json -Compress
} finally {
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
