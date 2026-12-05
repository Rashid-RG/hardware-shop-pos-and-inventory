# Provision a fixed recovery bootstrap from the approved Windows installation media.
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
function Install-ArsRecoveryTools([string]$Project,[string]$State) {
 $ErrorActionPreference='Stop'
 Assert-ArsPlainPath $State
 $source=Join-Path $Project 'scripts'
 $target=Join-Path $State 'update-tools'
 $names=@('expand-windows-release.ps1','windows-prepared-fingerprint.ps1',
  'windows-publisher-source.ps1','run-windows-trusted-incident-restore.ps1',
  'windows-detached-signature.ps1','verify-windows-signature.mjs','windows-setup-destination.ps1')
 $hashes=@{}
 foreach ($name in $names) {
  $path=Join-Path $source $name
  Assert-ArsPlainPath $path
  $item=Get-Item -LiteralPath $path -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 1048576) {throw 'Invalid recovery bootstrap file.'}
  $hashes[$name]=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
 }

 $existing=@(Get-ChildItem -LiteralPath $State -Force | Where-Object Name -ieq 'update-tools')
 if ($existing.Count) {
  Assert-ArsPlainPath $target
  if (-not $existing[0].PSIsContainer) {throw 'Existing recovery tools path requires review.'}
  $installed=@(Get-ChildItem -LiteralPath $target -Force)
  if ($installed.Count -ne $names.Count) {throw 'Existing recovery tools require review.'}
  foreach ($name in $names) {
   $file=Join-Path $target $name
   Assert-ArsPlainPath $file
   if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -cne $hashes[$name]) {
    throw 'Existing recovery tools differ from this setup package.'
   }
  }
  return
 }

 $pending=Join-Path $State ('.recovery-tools-'+[guid]::NewGuid().ToString('N'))
 [void][IO.Directory]::CreateDirectory($pending)
 try {
  foreach ($name in $names) {
   $path=Join-Path $pending $name
   [IO.File]::Copy((Join-Path $source $name),$path,$false)
   if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -cne $hashes[$name]) {
    throw 'Recovery bootstrap changed during copy.'
   }
  }
  [IO.Directory]::Move($pending,$target)
 } finally {
  if ([IO.Directory]::Exists($pending)) {
   foreach ($name in $names) {[IO.File]::Delete((Join-Path $pending $name))}
   [IO.Directory]::Delete($pending)
  }
 }
}

# Review only: never replace the stable recovery bootstrap from a running app.
# A verified legacy inventory is evidence for a future maintenance transaction,
# not authorization to run or migrate recovery tools.
function Get-ArsRecoveryBootstrapReview([string]$Project,[string]$State) {
 $ErrorActionPreference='Stop'
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $null=Review-ArsInstallationIdentity $Project $State
 $target=Join-Path $State 'update-tools'
 Assert-ArsPlainPath $target
 $legacy=@('expand-windows-release.ps1','windows-prepared-fingerprint.ps1','windows-publisher-source.ps1','run-windows-trusted-incident-restore.ps1')
 $modern=$legacy+@('windows-detached-signature.ps1','verify-windows-signature.mjs','windows-setup-destination.ps1')
 $entries=@(Get-ChildItem -LiteralPath $target -Force)
 $names=if ($entries.Count -eq $legacy.Count) {$legacy} elseif ($entries.Count -eq $modern.Count) {$modern} else {throw 'Unrecognized recovery bootstrap inventory.'}
 $manifest=Get-Content -LiteralPath (Join-Path $Project 'PILOT-FILES.json') -Raw|ConvertFrom-Json
 $records=[ordered]@{}
 foreach ($name in $names) {
  $file=Join-Path $target $name
  Assert-ArsPlainPath $file
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 1048576) {throw 'Invalid installed recovery bootstrap.'}
  $expected=$manifest.PSObject.Properties['scripts/'+$name]
  $digest=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
  if (-not $expected -or $digest -ine $expected.Value.sha256) {throw 'Recovery bootstrap differs from installed package evidence.'}
  $records[$name]=$digest
 }
 [ordered]@{schema=1;kind='windows-recovery-bootstrap-review';generation=$(if ($names.Count -eq 4) {'legacy'} else {'node-verifier'});files=$records;existingToolsRetained=$true;migrationAllowed=$false;activationAllowed=$false}
}
