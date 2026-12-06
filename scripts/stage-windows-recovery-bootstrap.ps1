# Explicit support operation; no replacement, service shutdown or database access.
param([Parameter(Mandatory=$true)][string]$InstalledProject,[Parameter(Mandatory=$true)][string]$Candidate,[Parameter(Mandatory=$true)][string]$Confirmation)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-stage-recovery-bootstrap.ps1')
Stage-ArsRecoveryBootstrap $InstalledProject $Candidate (Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor') $Confirmation | ConvertTo-Json -Compress
