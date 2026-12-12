# The coordinated update has already received explicit installation consent.
# Bind its shutdown to the durable hold and exact selected previous release;
# never accept a caller-supplied PID, secret, runtime or arbitrary project.
function Get-ArsCoordinatorShutdownProject([string]$Id,[string]$PreviousProject) {
 $ErrorActionPreference='Stop'
 if ($Id -cnotmatch '^[a-f0-9]{32}$') {throw 'Exact installed update ID required.'}
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $control=Join-Path $state 'desktop-control'
 function Read-CoordinatorRecord([string]$File) {
  Assert-ArsPlainPath $File
  $item=Get-Item -LiteralPath $File -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid update shutdown evidence.'}
  Get-Content -LiteralPath $File -Raw|ConvertFrom-Json
 }
 $hold=Read-CoordinatorRecord (Join-Path $control 'installed-update-pending.json')
 $saved=Read-CoordinatorRecord (Join-Path (Join-Path (Join-Path $state 'installed-update-recovery') $Id) 'orchestration.json')
 $reg=Read-CoordinatorRecord (Join-Path $state 'runtime-registration.json')
 if ($hold.schema -ne 1 -or $hold.kind -cne 'installed-update-pending' -or $hold.id -cne $Id -or $hold.activationAllowed -isnot [bool] -or $hold.activationAllowed -or $hold.previous -cnotmatch '^[a-f0-9]{64}$' -or $hold.candidate -cnotmatch '^[a-f0-9]{64}$' -or $hold.previous -ceq $hold.candidate) {throw 'Invalid installed update hold.'}
 if ($saved.schema -ne 1 -or $saved.id -cne $Id -or $saved.activationAllowed -isnot [bool] -or $saved.activationAllowed -or $saved.previous.digest -cne $hold.previous -or $saved.candidate.digest -cne $hold.candidate -or $saved.previous.project -ine $PreviousProject -or $saved.previous.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+$' -or $saved.previous.serverDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Exact update release binding required.'}
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 $null=Get-ArsRegisteredPermanentRuntime $reg.project $state
 $project=[IO.Path]::GetFullPath($PreviousProject)
 if ($project -ine $PreviousProject) {throw 'Invalid previous project path.'}
 Assert-ArsPlainPath $project
 $selection=Join-Path $control 'installed-selected-release.json'
 if (Test-Path -LiteralPath $selection) {
  $p=Read-CoordinatorRecord $selection
  if ($p.schema -ne 1 -or $p.kind -cne 'installed-release-pointer' -or $p.activationAllowed -isnot [bool] -or $p.activationAllowed -or $p.project -ine $project -or $p.version -cne $saved.previous.version -or $p.digest -cne $hold.previous -or $p.serverDigest -cne $saved.previous.serverDigest) {throw 'Selected previous release differs.'}
 } elseif ($reg.project -ine $project) {throw 'Registered original release differs.'}
 $server=Join-Path $project 'dist\server.cjs'
 Assert-ArsPlainPath $server
 if ((Get-FileHash -LiteralPath $server -Algorithm SHA256).Hash -ine $saved.previous.serverDigest) {throw 'Previous executable differs.'}
 if ((Read-CoordinatorRecord (Join-Path $project 'package.json')).version -cne $saved.previous.version) {throw 'Previous package version differs.'}
 return $project
}
