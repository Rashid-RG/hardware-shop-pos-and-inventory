# Fixed read-only worker. The parent verifies its own native mutex before
# and after review. No process shutdown, startup or database operations.
param([Parameter(Mandatory=$true)][string]$Project,[Parameter(Mandatory=$true)][string]$Version,[Parameter(Mandatory=$true)][ValidateSet('previous','candidate')][string]$Role)
$ErrorActionPreference='Stop'
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
. (Join-Path $PSScriptRoot 'windows-installed-release-review.ps1')
$result=Get-ArsInstalledReleaseReview $Project $Version $Role $state
if ($result.schema -ne 1 -or $result.activationAllowed -isnot [bool] -or $result.activationAllowed) {throw 'Invalid release review.'}
[Console]::WriteLine(($result|ConvertTo-Json -Compress -Depth 5))
