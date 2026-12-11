# Read-only benchmark against the already prepared signed candidate.
# The expected digest is independently retained at build preparation.
param([Parameter(Mandatory=$true)][ValidatePattern('^1\.0\.\d+$')][string]$Version)
$ErrorActionPreference='Stop'
$state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
$root=Join-Path (Join-Path $state 'prepared-releases') $Version
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
Assert-ArsPlainPath $root
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
$watch=[Diagnostics.Stopwatch]::StartNew()
$result=Assert-ArsPreparedFingerprint $root
$watch.Stop()
[ordered]@{schema=1;version=$Version;files=$result.files;digest=$result.digest;fingerprintMatched=$true;elapsedSeconds=[Math]::Round($watch.Elapsed.TotalSeconds,3);activationAllowed=$false}|ConvertTo-Json -Compress
