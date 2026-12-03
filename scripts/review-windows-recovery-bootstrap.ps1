# Read-only installed recovery bootstrap review. No database access or activation.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-install-recovery-tools.ps1')
$project=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
Get-ArsRecoveryBootstrapReview $project $state | ConvertTo-Json -Depth 5
