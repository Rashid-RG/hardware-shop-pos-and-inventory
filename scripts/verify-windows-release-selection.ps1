# Read-only installed release selection. Never creates an active pointer.
param([Parameter(Mandatory=$true)][string]$CandidateVersion,
      [Parameter(Mandatory=$true)][string]$CandidateDigest,
      [Parameter(Mandatory=$true)][string]$PreviousBuildDigest)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
if ($CandidateVersion -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$' -or $CandidateDigest -cnotmatch '^[a-f0-9]{64}$' -or $PreviousBuildDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid release selection binding.'}
$previous=[IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$candidate=Join-Path (Join-Path $state 'prepared-releases') $CandidateVersion
$control=Join-Path $state 'desktop-control'
$binding=Get-ArsInstalledLifecycleBinding $previous $control
Assert-ArsAdapterDefaultControl $binding
$null=Assert-ArsInstalledLifecycleStopped $binding
foreach ($project in @($previous,$candidate)) {
 Assert-ArsAdapterPlainPath $project
 foreach ($name in @('package.json','dist/server.cjs','dist/index.html')) {
  $file=Join-Path $project $name
  Assert-ArsAdapterPlainPath $file
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or $item.Length -lt 1) {throw 'Release entry point missing.'}
 }
}
$metadata=Get-Item -LiteralPath (Join-Path $candidate 'package.json') -Force
if ($metadata.Length -gt 65536 -or (Get-Content -LiteralPath $metadata.FullName -Raw|ConvertFrom-Json).version -cne $CandidateVersion) {throw 'Candidate version mismatch.'}
if ($previous -ieq $candidate -or $binding.version -ceq $CandidateVersion) {throw 'Distinct installed and candidate releases required.'}
if ((Assert-ArsPreparedFingerprint $candidate).digest -cne $CandidateDigest -or (Get-ArsPreparedFingerprint (Join-Path $previous 'dist')).digest -cne $PreviousBuildDigest) {throw 'Release selection fingerprint mismatch.'}
$null=Assert-ArsInstalledLifecycleStopped $binding
[ordered]@{schema=1;previousProject=$previous;previousVersion=$binding.version;previousBuildDigest=$PreviousBuildDigest;candidateProject=$candidate;candidateVersion=$CandidateVersion;candidateDigest=$CandidateDigest;selectionVerified=$true;activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false} | ConvertTo-Json -Compress
