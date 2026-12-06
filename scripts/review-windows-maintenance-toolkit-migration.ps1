# Observation-only prerequisite for full maintenance-toolkit migration.
# Run from independently authenticated support tooling. Never launch the
# candidate, alter registration, write authorization, or stop the POS.
param([Parameter(Mandatory=$true)][string]$Version)
$ErrorActionPreference='Stop'
if ($Version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {throw 'Exact stable candidate version required.'}
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
. (Join-Path $PSScriptRoot 'windows-installed-release-review.ps1')
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$runtime=Join-Path $state 'runtime'
$registration=Join-Path $state 'runtime-registration.json'
$identity=Join-Path $state 'installation-identity.json'
$binding=Join-Path $control 'database-binding.json'
$trust=Join-Path $state 'release-signing-public.pem'
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
function Get-RegistrationEvidence {
 $result=[ordered]@{}
 foreach ($p in @($registration,$identity,$binding,$trust)) {
  Assert-ArsPlainPath $p
  $item=Get-Item -LiteralPath $p -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid toolkit migration trust or registration evidence.'}
  $result[$p]=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()
 }
 return ($result|ConvertTo-Json -Compress)
}
function Assert-NoToolkitMigrationConflict {
 # The first migration design is limited to the original installed release
 # and a newer prepared signed candidate. Managed selection/recovery need
 # a separately bound migration protocol, not a fallback to the original.
 foreach ($name in @('installed-selected-release.json','installed-operational-release.json','installed-update-pending.json','maintenance.json','maintenance-shutdown.json','maintenance-hold.json','activation.json','handoff-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','runtime-previous.json','runtime-failed-candidate.json','switch-journal.json','runtime-migration-interrupted.json','repair-operational-authorization.json')) {
  if (Test-Path -LiteralPath (Join-Path $control $name)) {throw 'Existing selection or maintenance evidence requires separate review.'}
 }
 if (@(Get-ChildItem -LiteralPath $control -Force | Where-Object {$_.Name -match '^(runtime-switch-pending-|journal-history-|handoff-stage-|handoff-closure)'}).Count) {throw 'Interrupted maintenance evidence requires separate review.'}
 foreach ($name in @('.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json')) {
  if (Test-Path -LiteralPath (Join-Path $runtime $name)) {throw 'Writer recovery evidence requires separate review.'}
 }
 if ((Test-Path -LiteralPath (Join-Path $state 'recovery-bootstrap-transaction')) -or @(Get-ChildItem -LiteralPath $state -Force | Where-Object {$_.Name -match '^(\.fresh-runtime-|\.migration-runtime-|maintenance-toolkit-transaction)'}).Count) {throw 'Existing migration evidence requires separate review.'}
}
try {
 try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned native mutex requires recovery review.'}
 if (-not $owned) {throw 'Another native maintenance operation is active.'}
 foreach ($p in @($state,$control,$runtime)) {Assert-ArsPlainPath $p}
 Assert-NoToolkitMigrationConflict
 $before=Get-RegistrationEvidence
 $r=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
 if ($r.project -isnot [string] -or $r.project -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($r.project) -ine $r.project) {throw 'Invalid registered original installation.'}
 $original=$r.project
 $verifiedRuntime=Get-ArsRegisteredPermanentRuntime $original $state
 if ($verifiedRuntime -ine $runtime) {throw 'Registered runtime mismatch.'}
 $package=Join-Path $original 'package.json'
 Assert-ArsPlainPath $package
 $oldVersion=(Get-Content -LiteralPath $package -Raw|ConvertFrom-Json).version
 if ($oldVersion -isnot [string] -or $oldVersion -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -or [version]$Version -le [version]$oldVersion) {throw 'Newer toolkit candidate required.'}
 $candidate=Join-Path (Join-Path $state 'prepared-releases') $Version
 $prior=Get-ArsInstalledReleaseReview $original $oldVersion 'previous' $state
 $next=Get-ArsInstalledReleaseReview $candidate $Version 'candidate' $state
 if ($prior.provenance -cne 'retained-initial-installation' -or $next.provenance -cne 'signed-source-and-local-build' -or $prior.activationAllowed -ne $false -or $next.activationAllowed -ne $false -or $prior.digest -ceq $next.digest) {throw 'Toolkit provenance mismatch.'}
 foreach ($name in @('scripts/installed-coordinator-entry.mjs','scripts/windows-installed-native-host.mjs','scripts/windows-installed-update-native.ps1','scripts/windows-maintenance-center.ps1','scripts/show-windows-installed-update.ps1','scripts/windows-repair-runtime-binding.mjs','installer-runtime/maintenance-supervisor.exe')) {
  $path=Join-Path $candidate $name
  Assert-ArsPlainPath $path
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {throw 'Required toolkit entry is missing.'}
 }
 Assert-NoToolkitMigrationConflict
 if ((Get-RegistrationEvidence) -cne $before -or (Get-ArsRegisteredPermanentRuntime $original $state) -ine $runtime) {throw 'Registration or trust changed during toolkit review.'}
 [ordered]@{schema=1;kind='windows-maintenance-toolkit-migration-review';original=$prior;candidate=$next;runtime=$runtime;registrationEvidenceMatched=$true;observationOnly=$true;originalRetained=$true;executionAllowed=$false;migrationAllowed=$false;activationAllowed=$false;startupAllowed=$false}|ConvertTo-Json -Depth 5 -Compress
} finally {if ($owned) {$mutex.ReleaseMutex()};$mutex.Dispose()}
