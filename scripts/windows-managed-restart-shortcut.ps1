# Scoped legacy-installation bridge. Preserve the original registered links.
# Called only from a publisher-authenticated candidate or isolated CI fixture.
. (Join-Path $PSScriptRoot 'windows-desktop-registration.ps1')
$script:ArsManagedRestartCandidateProject=Split-Path -Parent $PSScriptRoot
function Get-ArsManagedRestartVersion([string]$Project) {
 $package=Join-Path $Project 'package.json'
 Assert-ArsPlainPath $package
 if ((Get-Item -LiteralPath $package).Length -gt 1048576) {throw 'Invalid release package.'}
 $version=(Get-Content -LiteralPath $package -Raw -ErrorAction Stop|ConvertFrom-Json).version
 if ($version -isnot [string] -or $version -cnotmatch '\A[0-9]{1,8}\.[0-9]{1,8}\.[0-9]{1,8}\z') {throw 'Invalid release version.'}
 return $version
}
function Resolve-ArsManagedRestartCandidate([string]$State,[string]$CandidateProject) {
 $ErrorActionPreference='Stop'
 $version=Get-ArsManagedRestartVersion $CandidateProject
 $project=Join-Path $State ('prepared-releases\'+$version)
 if ($CandidateProject -ine $project) {throw 'Shortcut helper must run from the selected prepared candidate.'}
 Assert-ArsPlainPath $project
 return [pscustomobject]@{version=$version;project=$project}
}
function Assert-ArsManagedRestartLink([string]$Path,[string]$Project) {
 $target=Join-Path $env:WINDIR 'System32\wscript.exe'
 $entry=Join-Path $Project 'Launch-Hardware-POS.vbs'
 $icon=Join-Path $Project 'installer-runtime\desktop-host\ARS-Distributors.exe'
 Assert-ArsShortcutFile $Path
 $item=Get-Item -LiteralPath $Path -Force
 if ($item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid managed restart shortcut.'}
 $hash=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
 $shell=New-Object -ComObject WScript.Shell
 try {
  $link=$shell.CreateShortcut($Path)
  try {
   if ($link.TargetPath -ine $target -or $link.Arguments -cne ('"'+$entry+'"') -or $link.WorkingDirectory -ine $Project -or ($link.IconLocation -replace ',\s*0$',',0') -ine ($icon+',0') -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -cne $hash) {throw 'Existing managed restart shortcut differs; no overwrite permitted.'}
  } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($link)}
 } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)}
 return $hash
}
function New-ArsManagedRestartLink([string]$Desktop,[string]$Project,[scriptblock]$AssertIdentity) {
 $ErrorActionPreference='Stop'
 Assert-ArsShortcutDirectory $Desktop
 $target=Join-Path $env:WINDIR 'System32\wscript.exe'
 $entry=Join-Path $Project 'Launch-Hardware-POS.vbs'
 $icon=Join-Path $Project 'installer-runtime\desktop-host\ARS-Distributors.exe'
 $native=Join-Path $Project 'installer-runtime\desktop-host\ARS-Distributors.exe'
 foreach ($p in @($Project,$target,$entry,$icon,$native)) {Assert-ArsPlainPath $p}
 $version=Get-ArsManagedRestartVersion $Project
 $path=Join-Path $Desktop ('ARS Distributor (Verified Restart '+$version+').lnk')
 & $AssertIdentity
 if (Test-Path -LiteralPath $path) {
  $hash=Assert-ArsManagedRestartLink $path $Project
  & $AssertIdentity
  return [pscustomobject]@{path=$path;sha256=$hash;created=$false;originalShortcutRetained=$true;activationAllowed=$false}
 }
 $pending=Join-Path $Desktop ('.ars-restart-'+[guid]::NewGuid().ToString('N')+'.lnk')
 $shell=New-Object -ComObject WScript.Shell
 try {
  $link=$shell.CreateShortcut($pending)
  try {
   $link.TargetPath=$target
   $link.Arguments='"'+$entry+'"'
   $link.WorkingDirectory=$Project
   $link.IconLocation=$icon+',0'
   $link.Description='ARS Distributor - verified managed restart launcher.'
   $link.Save()
  } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($link)}
 } finally {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)}
 $hash=Assert-ArsManagedRestartLink $pending $Project
 & $AssertIdentity
 [IO.File]::Move($pending,$path)
 if ((Assert-ArsManagedRestartLink $path $Project) -cne $hash) {throw 'Managed restart shortcut publication changed.'}
 return [pscustomobject]@{path=$path;sha256=$hash;created=$true;originalShortcutRetained=$true;activationAllowed=$false}
}
function Add-ArsVerifiedTestRestartShortcut([string]$State,[string]$Confirmation) {
 $ErrorActionPreference='Stop'
 if ($Confirmation -cne 'CREATE VERIFIED TEST RESTART SHORTCUT' -or $State -ine (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor')) {throw 'Explicit scoped test shortcut approval required.'}
 $control=Join-Path $State 'desktop-control'
 $registration=Join-Path $State 'runtime-registration.json'
 $receiptPath=Join-Path $control 'installed-operational-release.json'
 $candidate=Resolve-ArsManagedRestartCandidate $State $script:ArsManagedRestartCandidateProject
 $version=$candidate.version
 $project=$candidate.project
 foreach ($p in @($registration,$receiptPath,$project)) {Assert-ArsPlainPath $p}
 if ((Get-FileHash -LiteralPath $registration).Hash -ine '18ee81b1ffac3cf2c6aae928e0c1d9411573378fda1e8afd469357001541ac84' -or (Get-FileHash -LiteralPath (Join-Path $control 'database-binding.json')).Hash -ine '695081188a854dc364b51e971ebd219e5076ebfab7c87904c5bd558aebf011a6') {throw 'Exact test installation differs.'}
 $original=(Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json).project
 . (Join-Path $original 'scripts\windows-fresh-permanent-runtime.ps1')
 . (Join-Path $original 'scripts\windows-installed-release-review.ps1')
 $mutex=New-Object Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
 $owned=$false
 try {
  try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Interrupted launcher requires review.'}
  if (-not $owned) {throw 'Another launcher or maintenance operation is active.'}
  $runtime=Get-ArsRegisteredPermanentRuntime $original $State
  $node=Resolve-ArsPlainNodeExecutable
  $review=Get-ArsInstalledReleaseReview $project $version 'candidate' $State
  $resolver=Join-Path $project 'scripts\resolve-installed-operational-release.mjs'
  $raw=@(& $node $resolver --maintenance-review)
  if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Completed managed selection unavailable.'}
  $observation=$raw[0]|ConvertFrom-Json
  if ($observation.managed -ne $true -or $observation.project -ine $project -or $observation.runtime -ine $runtime -or $observation.version -cne $version -or $observation.executionAllowed -ne $false) {throw 'Verified selected release required.'}
  if ($review.digest -cne $observation.digest -or $review.serverDigest -cne $observation.serverDigest) {throw 'Selected signed build differs.'}
  $receiptHash=(Get-FileHash -LiteralPath $receiptPath).Hash
  $selectionPath=Join-Path $control 'installed-selected-release.json'
  $selectionHash=(Get-FileHash -LiteralPath $selectionPath).Hash
  $identity={
   if ((Get-FileHash -LiteralPath $registration).Hash -ine '18ee81b1ffac3cf2c6aae928e0c1d9411573378fda1e8afd469357001541ac84' -or
       (Get-FileHash -LiteralPath $receiptPath).Hash -cne $receiptHash -or (Get-FileHash -LiteralPath $selectionPath).Hash -cne $selectionHash -or
       (Get-ArsRegisteredPermanentRuntime $original $State) -ine $runtime) {throw 'Selected test identity changed.'}
   $current=Get-ArsInstalledReleaseReview $project $version 'candidate' $State
   if ((Get-ArsManagedRestartVersion $project) -cne $version -or $current.digest -cne $review.digest -or $current.serverDigest -cne $review.serverDigest) {throw 'Signed launcher build changed.'}
  }
  New-ArsManagedRestartLink ([Environment]::GetFolderPath('DesktopDirectory')) $project $identity
 } finally {if ($owned) {$mutex.ReleaseMutex()};$mutex.Dispose()}
}
