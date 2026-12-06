# Additional direct-access shortcut. Never overwrites the registered links,
# application files, runtime, database or recovery evidence.
. (Join-Path $PSScriptRoot 'windows-desktop-registration.ps1')
function Assert-ArsDirectMaintenanceLink([string]$Path,[string]$Target,[string]$Arguments,[string]$Project,[string]$Icon) {
 Assert-ArsShortcutFile $Path
 $item=Get-Item -LiteralPath $Path -Force
 if ($item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid direct-access shortcut.'}
 $hash=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
 $shell=New-Object -ComObject WScript.Shell
 try {
  $link=$shell.CreateShortcut($Path)
  try {
   if ($link.TargetPath -ine $Target -or $link.Arguments -cne $Arguments -or $link.WorkingDirectory -ine $Project -or ($link.IconLocation -replace ',\s*0$',',0') -ine ($Icon+',0') -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -cne $hash) {throw 'Existing direct-access shortcut differs; no overwrite permitted.'}
  } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($link)}
 } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)}
 return $hash
}
function New-ArsDirectMaintenanceLink([string]$Programs,[string]$Project,[string]$Target,[string]$Entry,[string]$Icon,[scriptblock]$AssertIdentity) {
 # Called only after verified registration or in an isolated native fixture.
 $ErrorActionPreference='Stop'
 Assert-ArsShortcutDirectory $Programs
 foreach ($p in @($Project,$Target,$Entry,$Icon)) {Assert-ArsPlainPath $p}
 if ($Entry -ine (Join-Path $Project 'scripts\windows-maintenance-center.ps1') -or $Icon -ine (Join-Path $Project 'public\ars-desktop.ico') -or $Target -ine (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe')) {throw 'Unexpected direct-access destination.'}
 $arguments='-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$Entry+'"'
 $path=Join-Path $Programs 'ARS Maintenance Center (Direct).lnk'
 & $AssertIdentity
 if (Test-Path -LiteralPath $path) {
  $hash=Assert-ArsDirectMaintenanceLink $path $Target $arguments $Project $Icon
  & $AssertIdentity
  return [pscustomobject]@{path=$path;sha256=$hash;created=$false;originalShortcutRetained=$true;activationAllowed=$false}
 }
 $pending=Join-Path $Programs ('.ars-maintenance-'+[guid]::NewGuid().ToString('N')+'.lnk')
 $shell=New-Object -ComObject WScript.Shell
 try {
  $link=$shell.CreateShortcut($pending)
  try {
   $link.TargetPath=$Target
   $link.Arguments=$arguments
   $link.WorkingDirectory=$Project
   $link.IconLocation=$Icon+',0'
   $link.Description='Open the original registered ARS Maintenance Center directly.'
   $link.Save()
  } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($link)}
 } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)}
 $hash=Assert-ArsDirectMaintenanceLink $pending $Target $arguments $Project $Icon
 & $AssertIdentity
 # Move is no-overwrite; an interrupted preparation leaves only a harmless
 # distinct temporary shortcut. No original shortcut is ever removed.
 [IO.File]::Move($pending,$path)
 if ((Assert-ArsDirectMaintenanceLink $path $Target $arguments $Project $Icon) -cne $hash) {throw 'Direct-access publication changed.'}
 return [pscustomobject]@{path=$path;sha256=$hash;created=$true;originalShortcutRetained=$true;activationAllowed=$false}
}
function Add-ArsRegisteredDirectMaintenanceShortcut([string]$State,[string]$Confirmation) {
 $ErrorActionPreference='Stop'
 if ($Confirmation -cne 'CREATE VERIFIED MAINTENANCE SHORTCUT' -or $State -ine (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor')) {throw 'Explicit registered shortcut approval required.'}
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $registration=Join-Path $State 'runtime-registration.json'
 Assert-ArsPlainPath $registration
 $file=Get-Item -LiteralPath $registration -Force
 if ($file.PSIsContainer -or $file.Length -lt 1 -or $file.Length -gt 65536) {throw 'Invalid runtime registration.'}
 $digest=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash
 $r=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
 if ($r.project -isnot [string] -or $r.project -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($r.project) -ine $r.project) {throw 'Invalid registered project.'}
 $project=$r.project
 $runtime=Get-ArsRegisteredPermanentRuntime $project $State
 $review=Review-ArsInstallationIdentity $project $State
 if ($review.installationIdentityMatched -ne $true) {throw 'Original installation identity not matched.'}
 $entry=Join-Path $project 'scripts\windows-maintenance-center.ps1'
 $icon=Join-Path $project 'public\ars-desktop.ico'
 $manifest=Get-Content -LiteralPath (Join-Path $project 'PILOT-FILES.json') -Raw|ConvertFrom-Json
 $expected=$manifest.PSObject.Properties['scripts/windows-maintenance-center.ps1']
 if (-not $expected -or $expected.Value.sha256 -notmatch '^[a-fA-F0-9]{64}$') {throw 'Maintenance script provenance unavailable.'}
 $verify={
  if ((Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash -cne $digest -or (Get-ArsRegisteredPermanentRuntime $project $State) -ine $runtime -or (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash -ine $expected.Value.sha256) {throw 'Original maintenance identity changed.'}
 }
 # Invoke synchronously in the caller's scope so imported registration
 # functions remain available to the identity check.
 New-ArsDirectMaintenanceLink ([Environment]::GetFolderPath('Programs')) $project (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') $entry $icon $verify
}
