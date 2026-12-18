# Fresh Windows pilot preparation only. Never updates an existing installation.
param([string]$ApprovedFeedVersion,[string]$ApprovedFeedCommit,[switch]$ApprovedWindowsOnlyFeed)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$root = Split-Path -Parent $PSScriptRoot
$setupSource=$root
$nativeStaging=$env:ARS_NATIVE_SETUP_STAGING
$setupCompleted=$false
$mailSummary=''
$script:arsSelectMailProfile=$false
$script:arsLocalMailBytes=$null
$title = 'RS Nextward ERP | Windows Setup (TEST)'
$mutex = New-Object System.Threading.Mutex($false,'Local\ARSDistributorFreshSetup')
$owned = $false
function Confirm-Step([string]$message) {
 return (Show-ArsSetupPage 'Protect existing business data' $message 'Confirm')
}
function Invoke-Checked([string]$program,[string[]]$arguments) {
 & $program @arguments
 if ($LASTEXITCODE -ne 0) { throw "$program failed (exit $LASTEXITCODE)." }
}
# Append-only, non-secret recovery evidence, outside the application tree.
function Write-ArsSetupCheckpoint([string]$phase) {
 $allowed=@('before-credentials','credentials-created','database-ready','shortcuts-created','registration-ready','completed')
 if ($phase -cnotin $allowed) { throw 'Invalid setup checkpoint.' }
 $base=Join-Path $env:LOCALAPPDATA 'RS Nextward'
 if (-not (Test-Path -LiteralPath $base)) { [void][IO.Directory]::CreateDirectory($base) }
 Assert-ArsPlainPath $base
 $journal=Join-Path $base 'ARS-setup-checkpoints'
 if (-not (Test-Path -LiteralPath $journal)) { [void][IO.Directory]::CreateDirectory($journal) }
 Assert-ArsPlainPath $journal
 if (-not $script:setupAttemptId) { $script:setupAttemptId=[guid]::NewGuid().ToString('N') }
 $record=[ordered]@{schema=1;attempt=$script:setupAttemptId;phase=$phase;installation=$root;manifestSha256=(Get-FileHash -LiteralPath (Join-Path $root 'PILOT-FILES.json') -Algorithm SHA256).Hash;utc=[DateTime]::UtcNow.ToString('o')}
 $file=Join-Path $journal ($script:setupAttemptId+'-'+$phase+'.json')
 if (Test-Path -LiteralPath $file) {
  Assert-ArsPlainPath $file
  $existing=Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
  if ($existing.attempt -cne $record.attempt -or $existing.phase -cne $record.phase -or $existing.installation -ine $record.installation -or $existing.manifestSha256 -cne $record.manifestSha256) { throw 'Existing checkpoint differs.' }
  $script:lastSetupCheckpoint=$phase
  return
 }
 $bytes=[Text.Encoding]::UTF8.GetBytes(($record|ConvertTo-Json -Compress))
 $stream=[IO.File]::Open($file,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try { $stream.Write($bytes,0,$bytes.Length);$stream.Flush($true) } finally { $stream.Dispose() }
 $script:lastSetupCheckpoint=$phase
}
function Complete-ArsSetupShortcuts([string]$project,[string]$desktop,[string]$programs) {
 $shell=New-Object -ComObject WScript.Shell
 try {
  foreach ($entry in (Get-ArsRegistrationPaths $desktop $programs)) {
   $target=Join-Path $env:WINDIR 'System32\wscript.exe'
   $launcher=Join-Path $project $entry.launcher
   $icon=Join-Path $project 'public\ars-desktop.ico'
   Assert-ArsPlainPath $launcher
   Assert-ArsPlainPath $icon
   $exists=Test-Path -LiteralPath $entry.path
   if ($exists) { Assert-ArsShortcutFile $entry.path }
   $link=$shell.CreateShortcut($entry.path)
   try {
    if ($exists) {
     if ($link.TargetPath -ine $target -or $link.Arguments -cne ('"'+$launcher+'"') -or $link.WorkingDirectory -ine $project -or ($link.IconLocation -replace ',\s*0$',',0') -ine ($icon+',0')) { throw 'An existing shortcut differs from this installation. It has been retained.' }
    } else {
     $link.TargetPath=$target
     $link.Arguments='"'+$launcher+'"'
     $link.WorkingDirectory=$project
     $link.Description='ARS Distributors | RS Nextward'
     $link.IconLocation=$icon+',0'
     if (Test-Path -LiteralPath $entry.path) { throw 'Shortcut appeared during setup. Existing shortcut retained.' }
     $link.Save()
    }
   } finally { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($link) }
  }
 } finally { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell) }
 [void](Get-ArsDesktopRegistration $project $desktop $programs)
}
# Resume only a proven database-ready attempt from identical installation media.
# Earlier uncertain database stages are deliberately excluded.
function Find-ArsRegistrationRecovery([string]$media) {
 $journal=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS-setup-checkpoints'
 if (-not (Test-Path -LiteralPath $journal)) { return }
 Assert-ArsPlainPath $journal
 $pending=@(Get-ChildItem -LiteralPath $journal -Filter '*-database-ready.json' -File | Where-Object {
  $_.Name -cmatch '^[a-f0-9]{32}-database-ready\.json$' -and
  -not (Test-Path -LiteralPath (Join-Path $journal ($_.Name.Substring(0,32)+'-completed.json')))
 })
 if ($pending.Count -eq 0) { return }
 if ($pending.Count -ne 1) { throw 'Multiple interrupted installations require support review.' }
 $file=$pending[0].FullName
 Assert-ArsPlainPath $file
 if ($pending[0].Length -gt 16384) { throw 'Invalid recovery checkpoint.' }
 $record=Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
 if ($record.schema -ne 1 -or $record.phase -cne 'database-ready' -or $record.attempt -cne $pending[0].Name.Substring(0,32)) { throw 'Invalid recovery checkpoint.' }
 $project=[IO.Path]::GetFullPath($record.installation)
 Assert-ArsPlainPath $project
 $manifest=Join-Path $project 'PILOT-FILES.json'
 Assert-ArsPlainPath $manifest
 $mediaManifest=Join-Path $media 'PILOT-FILES.json'
 $hash=(Get-FileHash -LiteralPath $mediaManifest).Hash
 if ($hash -cne $record.manifestSha256 -or (Get-FileHash -LiteralPath $manifest).Hash -cne $hash) { throw 'Recovery requires the same verified installer version.' }
 # Check all package paths against the trusted media manifest, never execute old scripts.
 $records=(Get-Content -LiteralPath $mediaManifest -Raw | ConvertFrom-Json).PSObject.Properties
 foreach ($entry in $records) {
  if ($entry.Name -match '[\\:*?"<>|\x00-\x1f]' -or $entry.Name.StartsWith('/') -or $entry.Name -match '(^|/)\.{1,2}(/|$)') { throw 'Unsafe recovery package path.' }
  $installed=Join-Path $project $entry.Name
  Assert-ArsPlainPath $installed
  if ((Get-FileHash -LiteralPath $installed).Hash -ine $entry.Value.sha256) { throw 'Installed package differs from recovery media.' }
 }
 foreach ($name in @('.env.local','dist/server.cjs','dist/index.html')) { Assert-ArsPlainPath (Join-Path $project $name) }
 . (Join-Path $PSScriptRoot 'windows-rclone-runtime.ps1')
 [void](Get-ArsBundledRclone $project)
 return $record
}
function Assert-ArsRecoveryDatabase {
 $plan=Wait-ArsDockerReady
 if ($plan.Docker -ne 'ready') { throw 'Local Docker engine unavailable for recovery.' }
 $db=@((Get-ArsDockerInventory 'inspect --type container ars-windows-pilot-postgres') -join [Environment]::NewLine | ConvertFrom-Json)
 if ($db.Count -ne 1 -or $db[0].Name -cne '/ars-windows-pilot-postgres' -or $db[0].Config.Labels.'com.docker.compose.project' -cne 'ars-windows-pilot' -or $db[0].Config.Labels.'com.docker.compose.service' -cne 'postgres' -or $db[0].State.Health.Status -cne 'healthy') { throw 'The existing database is not verified healthy. No recovery changes made.' }
 $mount=@($db[0].Mounts | Where-Object {$_.Destination -ceq '/var/lib/postgresql/data'})
 if ($mount.Count -ne 1 -or $mount[0].Type -cne 'volume' -or $mount[0].Name -cne 'ars-windows-pilot_pilot_pgdata') { throw 'Database storage identity differs.' }
 $binding=@($db[0].NetworkSettings.Ports.'5432/tcp')
 if ($binding.Count -ne 1 -or $binding[0].HostIp -cne '127.0.0.1' -or $binding[0].HostPort -cne '5433') { throw 'Database port binding differs.' }
}
function New-Secret {
 $bytes = New-Object byte[] 48
 $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
 try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
 return [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
}
function Get-ArsReleaseTrustBytes {
 $pem=Get-Content -LiteralPath (Join-Path $root 'release-trust\release-signing-public.pem') -Raw
 if ($pem -notmatch '\A-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PUBLIC KEY-----\s*\z') { throw 'Invalid RS Nextward public key.' }
 $der=[Convert]::FromBase64String($Matches[1])
 $sha=[Security.Cryptography.SHA256]::Create()
 try { $fingerprint=[BitConverter]::ToString($sha.ComputeHash($der)).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
 if ($fingerprint -cne '5585a52128cf936b283116885a9c6f47555827ea1f092e9e82651ef77a0a9fb6') { throw 'RS Nextward public key fingerprint mismatch.' }
 return [Text.Encoding]::ASCII.GetBytes($pem)
}
function Assert-FreshFiles {
 foreach ($name in @('.env.local','uploads','backups')) {
  if (Test-Path -LiteralPath (Join-Path $root $name)) { throw 'Existing runtime detected. Fresh setup is blocked.' }
 }
 $state = Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
 if (Test-Path -LiteralPath $state) { throw 'Existing installation or recovery state detected. Contact support.' }
 foreach ($folder in @([Environment]::GetFolderPath('DesktopDirectory'),[Environment]::GetFolderPath('Programs'))) {
  if (Test-Path -LiteralPath (Join-Path $folder 'ARS Distributor.lnk')) { throw 'Existing shortcut detected. Fresh setup is blocked.' }
 }
}
function Assert-Fresh {
 Assert-FreshFiles
 foreach ($tool in @('node','npm.cmd','docker')) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Missing prerequisite: $tool." }
 }
 Invoke-Checked 'node' @('-e',"const [a,b]=process.versions.node.split('.').map(Number);if(!((a===22&&b>=12)||a===24))process.exit(1)")
 $plan=Wait-ArsDockerReady
 if ($plan.Docker -ne 'ready') { throw 'Docker Desktop is not ready. Restart Docker Desktop safely and retry. Existing data is retained.' }
 $volumes = @(Get-ArsDockerInventory 'volume ls --format "{{.Name}}"')
 if ($volumes | Where-Object { $_ -match 'ars-mint|ars-windows-pilot' }) { throw 'Existing installed ARS database volume detected. No setup changes made.' }
 $containers = @(Get-ArsDockerInventory 'ps -a --format "{{.Names}}"')
 if ($containers -contains 'ars-windows-pilot-postgres') { throw 'Existing installed ARS container detected.' }
 $legacyVolumes=@($volumes | Where-Object { $_ -match 'hardware_pos_pgdata' })
 if ($legacyVolumes.Count -gt 0 -or $containers -contains 'hardware-pos-postgres') {
  if ($legacyVolumes.Count -ne 1 -or $legacyVolumes[0] -cne 'hardware-shop-pos-and-inventory_hardware_pos_pgdata' -or $containers -cnotcontains 'hardware-pos-postgres') { throw 'Unrecognized legacy database layout. Contact support; all data retained.' }
  # Retry only the read-only inspection, retaining the original identity checks.
  $legacy=@((Get-ArsDockerInventory 'inspect --type container hardware-pos-postgres') -join [Environment]::NewLine | ConvertFrom-Json)
  if ($legacy.Count -ne 1 -or $legacy[0].Name -cne '/hardware-pos-postgres') { throw 'Unexpected legacy container identity.' }
  $state=$legacy[0].State
  if ($state.Status -cne 'exited' -or $state.Running -ne $false -or $state.Restarting -ne $false -or $state.Paused -ne $false) { throw 'The old ARS development database must be stopped before continuing.' }
  $mounts=@($legacy[0].Mounts | Where-Object { $_.Destination -ceq '/var/lib/postgresql/data' })
  if ($mounts.Count -ne 1 -or $mounts[0].Type -cne 'volume' -or $mounts[0].Name -cne $legacyVolumes[0]) { throw 'Legacy database volume binding could not be verified.' }
  if (-not $script:legacyAcceptanceConfirmed) {
   if (-not (Confirm-Step 'A stopped legacy ARS development database was detected. Setup will retain it and create a separate empty acceptance database. Confirm that you have a verified backup and will keep the old container stopped during testing. No migration or deletion will occur.')) { throw 'Separate acceptance installation cancelled.' }
   $script:legacyAcceptanceConfirmed=$true
  }
 }
 if (Get-NetTCPConnection -LocalPort 3000,5433 -State Listen -ErrorAction SilentlyContinue) { throw 'Required local ports are already occupied.' }
}
try {
 try { $owned=$mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned=$true }
 if (-not $owned) { return }
 Set-Location -LiteralPath $root
 . (Join-Path $PSScriptRoot 'windows-setup-resume.ps1')
 Consume-ArsSetupResume
 . (Join-Path $PSScriptRoot 'windows-setup-ui.ps1')
 . (Join-Path $PSScriptRoot 'windows-desktop-registration.ps1')
 . (Join-Path $PSScriptRoot 'windows-setup-stage.ps1')
 $hasOfflineNpm=Test-Path -LiteralPath (Join-Path $root 'installer-runtime/offline-npm')
 $hasOfflinePostgres=Test-Path -LiteralPath (Join-Path $root 'installer-runtime/offline-postgres')
 if ($hasOfflineNpm -ne $hasOfflinePostgres) {throw 'Incomplete offline installation media. Both signed dependency bundles are required.'}
 $offlineEdition=$hasOfflineNpm -and $hasOfflinePostgres
 $script:arsOfflineOnly=$offlineEdition
 $welcomeMessage='RS Nextward ERP for Windows - TEST only. Do not enter live business data.'+"`r`n`r`n"
 if ($offlineEdition) {
  $welcomeMessage+='Offline setup includes the app and PostgreSQL. No packages will be downloaded. If a Windows component is missing, use the verified installer supplied with this kit or ask support. Windows may ask for permission or a restart.'
 } else {
  $welcomeMessage+='Stay connected to the internet. Setup checks Node.js and Docker Desktop and downloads missing components. Windows may ask for permission or a restart.'
 }
 if (-not (Show-ArsSetupPage 'Set up RS Nextward ERP' $welcomeMessage 'Continue')) { return }
 [void](Get-ArsReleaseTrustBytes)
 # Invalid or older setup checkpoints must never become fresh installation
 # permission. Route them to diagnostics instead of a generic failure screen.
 $registrationRecoveryBlocked=$false
 $recovery=$null
 try { $recovery=Find-ArsRegistrationRecovery $root }
 catch {
  $registrationRecoveryBlocked=$true
  $existingState=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
  if (-not (Test-Path -LiteralPath $existingState)) {
   [void](Show-ArsSetupPage 'Interrupted installation requires review' 'Setup found incomplete or unverified registration evidence. Resume requires the exact original installer and verified database evidence. Fresh installation is blocked. Retain all existing files and contact RS Nextward support.' 'Close')
   return
  }
 }
 if (-not $recovery) {
  $existingState=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
  if (Test-Path -LiteralPath $existingState) {
   # Existing installations are never a fresh setup target. A separate
   # direct-access shortcut may be added only to verified original tools.
   # Original registered shortcuts, files and recovery evidence are retained.
   $programs=[Environment]::GetFolderPath('Programs')
   $maintenance=Join-Path $programs 'RS Nextward Maintenance Center.lnk'
   $message='An existing ARS installation or recovery state was found. Fresh installation is blocked to protect invoices, stock and database records.'
   $direct=$null
   if (-not $registrationRecoveryBlocked -and (Test-Path -LiteralPath (Join-Path $existingState 'runtime-registration.json') -PathType Leaf)) {
    if (Show-ArsSetupPage 'Existing installation detected' ($message+"`r`n`r`nIf the Maintenance Center shortcut does not open, create a separate verified direct-access shortcut. The original shortcut, installed files and all business records will be retained.") 'Repair maintenance access') {
     try {
      . (Join-Path $PSScriptRoot 'windows-direct-maintenance-shortcut.ps1')
      $direct=Add-ArsRegisteredDirectMaintenanceShortcut $existingState 'CREATE VERIFIED MAINTENANCE SHORTCUT'
      if ($direct.originalShortcutRetained -ne $true -or $direct.activationAllowed -ne $false) {throw 'Invalid shortcut result.'}
      [void](Show-ArsSetupPage 'Maintenance access ready' 'Open Start and search for ARS Maintenance Center (Direct). This shortcut bypasses the original VBS launcher. The installed maintenance tools still independently check all recovery and update requirements.' 'Close')
      return
     } catch {
      [void](Show-ArsSetupPage 'Direct access could not be verified' 'No existing shortcut was overwritten. Retain the installation and recovery evidence. Continue to the existing recovery review.' 'Continue')
     }
    } else {return}
   }
   if (-not $registrationRecoveryBlocked -and (Test-Path -LiteralPath $maintenance -PathType Leaf) -and -not (Test-Path -LiteralPath (Join-Path $existingState 'runtime-registration.json'))) {
    Assert-ArsShortcutFile $maintenance
    if (Show-ArsSetupPage 'Existing installation detected' ($message+"`r`n`r`nOpen the existing Maintenance Center from the Start menu folder.") 'Show Maintenance Center') {
     $explorer=Join-Path $env:WINDIR 'explorer.exe'
     Assert-ArsPlainPath $explorer
     Start-Process -FilePath $explorer -ArgumentList ('/select,"'+$maintenance+'"')
    }
   } else {
    # Missing shortcut is not permission to install or execute downloaded code
    # against an older runtime. Locate the original registered package only.
    $recoveryEntry=$null
    try {
     if ($registrationRecoveryBlocked) {throw 'Interrupted registration requires read-only review.'}
     $identityPath=Join-Path $existingState 'installation-identity.json'
     Assert-ArsPlainPath $identityPath
     $identityFile=Get-Item -LiteralPath $identityPath -Force
     if ($identityFile.PSIsContainer -or $identityFile.Length -lt 1 -or $identityFile.Length -gt 65536) {throw 'Invalid installation identity.'}
     $identity=Get-Content -LiteralPath $identityPath -Raw | ConvertFrom-Json
     if ($identity.schema -ne 1 -or $identity.kind -cne 'windows-installation-identity-observation' -or $identity.desktopSid -cne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or $identity.installation -isnot [string] -or $identity.installation -notmatch '^[A-Za-z]:\\') {throw 'Unrecognized installation identity.'}
     $installedProject=[IO.Path]::GetFullPath($identity.installation)
     . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
     $review=Review-ArsInstallationIdentity $installedProject $existingState
     if ($review.installationIdentityMatched -ne $true) {throw 'Installation identity unavailable.'}
     $entry=Join-Path $installedProject 'scripts\show-windows-recovery-center.ps1'
     Assert-ArsPlainPath $entry
     $manifest=Get-Content -LiteralPath (Join-Path $installedProject 'PILOT-FILES.json') -Raw | ConvertFrom-Json
     $expected=$manifest.PSObject.Properties['scripts/show-windows-recovery-center.ps1']
     if (-not $expected -or (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash -ine $expected.Value.sha256) {throw 'Recovery script not verified.'}
     $recoveryEntry=$entry
    } catch { $recoveryEntry=$null }
    if ($recoveryEntry) {
     if (Show-ArsSetupPage 'Existing installation requires recovery' ($message+"`r`n`r`nA verified installed Recovery Center was found. Open it to review the existing database. Setup will not repair, replace or activate this installation.") 'Open Recovery Center') {
      if ((Get-FileHash -LiteralPath $recoveryEntry -Algorithm SHA256).Hash -ine $expected.Value.sha256) {throw 'Recovery script changed.'}
      $powershell=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
      Assert-ArsPlainPath $powershell
      Start-Process -FilePath $powershell -ArgumentList ('-NoProfile -STA -WindowStyle Hidden -File "'+$recoveryEntry+'"') -WorkingDirectory $installedProject -Wait
     }
     return
    }
    # Diagnostics for a damaged or older installation must not execute its files.
    # Display only presence of known evidence, not its contents or credentials.
    $findings=@()
    foreach ($name in @('installation-identity.json','runtime-registration.json','desktop-control\database-binding.json','desktop-control\instance.json','desktop-control\installed-update-pending.json','runtime\.ars-writer-loss.json','runtime\.ars-writer-cold-start.json')) {
     $itemPath=Join-Path $existingState $name
     try {
      if (Test-Path -LiteralPath $itemPath) {
       Assert-ArsPlainPath $itemPath
       $item=Get-Item -LiteralPath $itemPath -Force
       if ($item.PSIsContainer) {throw 'Unexpected directory.'}
       $findings+=($name+' : present')
      } else {$findings+=($name+' : not found')}
     } catch {$findings+=($name+' : requires review')}
    }
    if ($registrationRecoveryBlocked) {$message+="`r`n`r`nAn incomplete or unverified setup checkpoint was detected. Only read-only review is available."}
    if (Show-ArsSetupPage 'Existing installation requires recovery' ($message+"`r`n`r`nThe installed Recovery Center could not be verified. You can view a read-only inventory of recovery evidence. No database connection, repair, restart or activation is performed.") 'View recovery diagnostics') {
     [void](Show-ArsSetupPage 'Recovery evidence inventory' (($findings -join "`r`n")+"`r`n`r`nPresence does not establish validity. Share this screen with RS Nextward support. Do not uninstall or delete data.") 'Close')
    }
   }
   return
  }
  if ($registrationRecoveryBlocked) {throw 'Unresolved setup checkpoint blocks fresh installation.'}
  Assert-FreshFiles
 }
 $terms=Get-Content -LiteralPath (Join-Path $root 'docs\pilot-installation-terms.txt') -Raw -Encoding UTF8
 if (-not (Show-ArsSetupPage 'Installation agreement' ($terms -replace '\r?\n',"`r`n") 'Accept and continue' -Agreement)) { return }
 . (Join-Path $PSScriptRoot 'windows-prerequisites.ps1')
 if ($recovery) {
  if (-not (Show-ArsSetupPage 'Resume installation' 'A verified database-ready checkpoint was found. Setup will check the existing database and finish registration without recreating it.' 'Resume')) { return }
  $root=[IO.Path]::GetFullPath($recovery.installation)
  $script:setupAttemptId=$recovery.attempt
  $script:lastSetupCheckpoint='database-ready'
  Set-Location -LiteralPath $root
  Open-ArsProgress
  Set-ArsProgress 3 'Checking the existing database...'
  Assert-ArsRecoveryDatabase
 } else {
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 # System drive is the default Docker/Windows prerequisite storage location.
 # Check before running installers; custom Docker storage is not inferred.
 Assert-ArsSetupDiskSpace $env:WINDIR 8GB
 Open-ArsProgress
 Set-ArsProgress 0 'Checking and preparing system prerequisites...'
 $prerequisitesReady=Install-ArsMissingPrerequisites
 if (-not $prerequisitesReady) { return }
 # Both native Windows installer editions carry the same release-verified tool.
 Set-ArsProgress 0 'Checking bundled encrypted backup utility...'
 . (Join-Path $PSScriptRoot 'windows-rclone-runtime.ps1')
 [void](Get-ArsBundledRclone $root)
 . (Join-Path $PSScriptRoot 'windows-desktop-window.ps1')
 if (-not (Test-ArsDesktopRuntime $root)) {
  . (Join-Path $PSScriptRoot 'windows-offline-webview.ps1')
  $webview=Get-ArsOfflineWebViewInstaller $root
  if ($webview) {
   if (-not (Show-ArsSetupPage 'Windows desktop runtime' 'Install the verified bundled Microsoft WebView2 standalone runtime. Administrator permission may be required.' 'Install runtime')) { return }
   Set-ArsProgress 0 'Installing bundled Microsoft WebView2 Runtime...'
   Invoke-ArsOfflineWebViewInstall $root
  } elseif ($script:arsOfflineOnly) {
   throw 'Offline setup needs Microsoft WebView2 Runtime already installed or its verified standalone installer bundled in the media. No online download attempted.'
  } else {
   if (-not (Show-ArsSetupPage 'Windows desktop runtime' 'ARS uses its own native window. Microsoft Edge WebView2 Runtime is required. Setup can install the Microsoft runtime using Windows Package Manager.' 'Install runtime')) { return }
   Invoke-ArsSetupStage 'prerequisite-webview'
  }
  if (-not (Test-ArsDesktopRuntime $root)) {throw 'Microsoft WebView2 Runtime installation was not confirmed. Reopen Setup after installing the runtime.'}
 }
 Assert-Fresh
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 # Validate shortcut destinations before creating any database.
 Assert-ArsRegistrationVacant ([Environment]::GetFolderPath('DesktopDirectory')) ([Environment]::GetFolderPath('Programs'))
 $destination=Select-ArsSetupDestination
 if (-not $destination) { return }
 if ($script:arsSelectMailProfile) {
  $picker=New-Object Windows.Forms.OpenFileDialog
  try {
   $picker.Title='Select the RS Nextward TEST email setup file'
   $picker.Filter='TEST email setup (*.txt)|*.txt'
   $picker.RestoreDirectory=$true
   if ($picker.ShowDialog($script:progressForm) -ne [Windows.Forms.DialogResult]::OK) { return }
   $path=$picker.FileName
   if ($path -notmatch '^[A-Za-z]:\\' -or ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($path))).DriveType -ne [IO.DriveType]::Fixed) { throw 'Select a file on a local fixed disk.' }
   Assert-ArsPlainPath $path
   if ((Get-Item -LiteralPath $path).Length -ne 51) { throw 'Invalid TEST email setup file.' }
   $script:arsLocalMailBytes=[IO.File]::ReadAllBytes($path)
   $profileHash=[Security.Cryptography.SHA256]::Create()
   try { $pin=[BitConverter]::ToString($profileHash.ComputeHash($script:arsLocalMailBytes)).Replace('-','').ToLowerInvariant() } finally { $profileHash.Dispose() }
   if ($pin -cne '3a7a8e4e3d64e787daabfbc335d55f53919f82f47691e826cbcec8b876d028ed') { throw 'This file is not the approved TEST relay profile.' }
  } finally { $picker.Dispose() }
 }
 $recoveryDestination=Get-ArsRecoveryDestination $destination
 if ($recoveryDestination -ne $destination) {
  if (-not (Show-ArsSetupPage 'Recover interrupted installation' ("An earlier setup folder already exists. Setup can continue in a new, separate folder without modifying the earlier files or database."+[Environment]::NewLine+[Environment]::NewLine+"New location: "+$recoveryDestination) 'Use new folder')) { return }
  $destination=$recoveryDestination
 }
 if (-not (Show-ArsSetupPage 'Ready to install' ('Install in: '+$destination+[Environment]::NewLine+[Environment]::NewLine+'Setup will copy the verified app and create a new private database. If you expected to see an existing business, cancel and contact support before continuing.') 'Install')) { return }
 # Reserve additional build/dependency space on the selected drive.
 # If the destination shares the Windows volume, combine the reserves.
 $sameVolume=[IO.Path]::GetPathRoot($destination) -ieq [IO.Path]::GetPathRoot($env:WINDIR)
 $script:arsFreshSetupReserve=if ($sameVolume) {11GB} else {3GB}
 Assert-ArsSetupDiskSpace $destination $script:arsFreshSetupReserve
 Open-ArsProgress
 Set-ArsProgress 0 'Verifying database safety before copying files...'
 Assert-Fresh
 Set-ArsProgress 0 'Copying verified installation files...'
 Copy-ArsPilotRelease $root $destination
 [void](Get-ArsBundledRclone $destination)
 $root=$destination
 Set-Location -LiteralPath $root
 Set-ArsProgress 0 'Verifying Docker connection after file copying...'
 Assert-Fresh
 Set-ArsProgress 0 'Installing locked application dependencies...'
 Invoke-ArsSetupStage 'prepare-downloads'
 Invoke-ArsSetupStage 'dependencies'
 Set-ArsProgress 1 'Building the production application...'
 Invoke-ArsSetupStage 'build'
 Assert-Fresh
 Invoke-ArsSetupStage 'prepare-postgres'
 Set-ArsProgress 2 'Preparing private database credentials...'
 Write-ArsSetupCheckpoint 'before-credentials'
 # Create configuration exclusively. Never replace credentials or use legacy defaults.
 $password=New-Secret
 # Both Windows probes extract this block. Keep the mail reader with its caller.
 # Optional installer-owned TEST origin. Never import invitations or operator credentials.
 function Get-ArsFreshTestMail([string]$Project,[byte[]]$LocalProfile) {
  $name='rsn-pilot-mail.txt'
  $file=Join-Path $Project $name
  $entry=(Get-Content -LiteralPath (Join-Path $Project 'PILOT-FILES.json') -Raw | ConvertFrom-Json).PSObject.Properties[$name]
  if ($null -ne $LocalProfile) {
   if ($entry -or (Test-Path -LiteralPath $file)) { throw 'Cannot override packaged TEST mail settings.' }
   $bytes=$LocalProfile
  } else {
  if (-not $entry -and -not (Test-Path -LiteralPath $file)) { return }
  if (-not $entry -or -not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Incomplete TEST mail package.' }
  Assert-ArsPlainPath $file
  if ((Get-Item -LiteralPath $file).Length -gt 128) { throw 'Invalid TEST mail profile.' }
  $bytes=[IO.File]::ReadAllBytes($file)
  }
  $sha=[Security.Cryptography.SHA256]::Create()
  try { $actual=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
  if ($actual -cne '3a7a8e4e3d64e787daabfbc335d55f53919f82f47691e826cbcec8b876d028ed' -or ($entry -and $actual -cne $entry.Value.sha256)) { throw 'Unexpected TEST relay.' }
  $origin=[Text.Encoding]::ASCII.GetString($bytes)
  $installation=[guid]::NewGuid().ToString('D')
  return @("ARS_MANAGED_MAIL_ORIGIN=$origin","ARS_MANAGED_MAIL_BOOTSTRAP_ID=$installation",
   'ARS_MANAGED_MAIL_STAGING=true','ARS_MANAGED_MAIL_STAGING_ENROLLMENT=true',
   'ARS_MANAGED_MAIL_STAGING_ACTIVATION=false','ARS_MANAGED_MAIL_STAGING_DELIVERY=false',
   'ARS_MANAGED_MAIL_STAGING_RECOVERY=false','ARS_MANAGED_MAIL_STAGING_RENEWAL=false',
   'ARS_MANAGED_MAIL_STAGING_CUSTOMER_VERIFICATION=false')
 }
 $issuerName='rsn-pilot-issuer.txt'
 $issuerPath=Join-Path $root $issuerName
 $issuerEntry=(Get-Content -LiteralPath (Join-Path $root 'PILOT-FILES.json') -Raw | ConvertFrom-Json).PSObject.Properties[$issuerName]
 $issuer=$null
 if ($issuerEntry -or (Test-Path -LiteralPath $issuerPath)) {
  Assert-ArsPlainPath $issuerPath
  if (-not $issuerEntry -or (Get-Item -LiteralPath $issuerPath).Length -ne 60) { throw 'Invalid TEST issuer file.' }
  $bytes=[IO.File]::ReadAllBytes($issuerPath)
  $hash=[Security.Cryptography.SHA256]::Create()
  try { $digest=[BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-','') } finally { $hash.Dispose() }
  $issuer=[Text.Encoding]::ASCII.GetString($bytes)
  if ($digest -ine $issuerEntry.Value.sha256 -or $issuer -cnotmatch '^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$' -or [Convert]::ToBase64String([Convert]::FromBase64String($issuer)) -cne $issuer) { throw 'Invalid TEST public issuer.' }
 }
 $freshMail=@(Get-ArsFreshTestMail $root -LocalProfile $script:arsLocalMailBytes)
 if ($freshMail.Count) {
  $publicId=($freshMail[1] -split '=',2)[1]
  $mailSummary="`r`n`r`nTEST mail installation ID: $publicId`r`nGive this ID to your TEST administrator for the invitation. Automatic delivery is off."
 }
 $jwt=New-Secret
 $config=Join-Path $root '.env.local'
 $identity=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=New-Object Security.AccessControl.FileSecurity
 $acl.SetAccessRuleProtection($true,$false)
 $rule=New-Object Security.AccessControl.FileSystemAccessRule($identity,'FullControl','Allow')
 $acl.AddAccessRule($rule)
 # Apply the protected DACL at creation, not through a write-only handle
 # (which lacks WRITE_DAC). Never write secrets into an inherited-access file.
 $stream=[IO.FileStream]::new($config,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$acl)
 try {
  $lines=@('ARS_WINDOWS_PILOT=1',"ARS_WINDOWS_DB_PASSWORD=$password","DATABASE_URL=postgresql://ars:$password@127.0.0.1:5433/hardware_pos_ars","JWT_SECRET=$jwt")
  $lines+=$freshMail
  if ($issuer) {
   $lines+="RSN_WINDOWS_TEST_ID=rsn_biz_$([Guid]::NewGuid().ToString('N'))"
   $lines+="RSN_WINDOWS_TEST_ISSUER=$issuer"
  }
  $data=[Text.Encoding]::UTF8.GetBytes(($lines -join [Environment]::NewLine)+[Environment]::NewLine)
  $stream.Write($data,0,$data.Length)
 } finally { $stream.Dispose() }
 Write-ArsSetupCheckpoint 'credentials-created'
 if ($offlineEdition) { Set-ArsProgress 3 'Starting the bundled PostgreSQL database...' } else { Set-ArsProgress 3 'Preparing and starting PostgreSQL...' }
 # Separate Compose project and loopback-only port. No deletion on failure.
 Invoke-ArsSetupStage 'database'
 Write-ArsSetupCheckpoint 'database-ready'
 }
 Set-ArsProgress 4 'Creating desktop and Start menu shortcuts...'
 # Create user shortcuts only if no existing shortcut would be overwritten.
 $desktop=[Environment]::GetFolderPath('DesktopDirectory')
 $programs=[Environment]::GetFolderPath('Programs')
 if (-not $recovery) { Assert-ArsRegistrationVacant $desktop $programs }
 do {
  try { Complete-ArsSetupShortcuts $root $desktop $programs; $shortcutsReady=$true }
  catch {
   $shortcutsReady=$false
   if (-not (Show-ArsSetupPage 'Complete desktop registration' 'The database is ready, but desktop shortcuts could not be completed. Close any programs locking the shortcut files and select Retry. Existing shortcuts and database credentials will be retained.' 'Retry')) { throw }
  }
 } until ($shortcutsReady)
 Write-ArsSetupCheckpoint 'shortcuts-created'
 # Record the application only, separately from mutable business storage.
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
 [void][IO.Directory]::CreateDirectory($state)
 $trustBytes=[byte[]](Get-ArsReleaseTrustBytes)
 Assert-ArsPlainPath $state
 $trustPath=Join-Path $state 'release-signing-public.pem'
 if (Test-Path -LiteralPath $trustPath) {
  Assert-ArsPlainPath $trustPath
  if (-not $recovery -or [Convert]::ToBase64String([IO.File]::ReadAllBytes($trustPath)) -cne [Convert]::ToBase64String($trustBytes)) { throw 'Existing release trust differs.' }
 } else {
  $trustStream=[IO.File]::Open($trustPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try { $trustStream.Write($trustBytes,0,$trustBytes.Length);$trustStream.Flush($true) } finally { $trustStream.Dispose() }
 }
 . (Join-Path $PSScriptRoot 'windows-install-recovery-tools.ps1')
 Install-ArsRecoveryTools $root $state
 if ($recovery -and (Test-Path -LiteralPath (Join-Path $state 'desktop-registration.json'))) { [void](Review-ArsDesktopRegistration $root $state $desktop $programs) }
 else { Write-ArsDesktopRegistration $root $state $desktop $programs }
 if ($recovery -and (Test-Path -LiteralPath (Join-Path $state 'installation-identity.json'))) { [void](Review-ArsInstallationIdentity $root $state) }
 else { Write-ArsInstallationIdentity $root $state }
 # Use the verified installed package, not the temporary extraction directory.
 Set-ArsProgress 4 'Verifying installation and registering permanent runtime...'
 . (Join-Path $root 'scripts/windows-fresh-permanent-runtime.ps1')
 [void](Initialize-ArsFreshPermanentRuntime $root $state $script:setupAttemptId)
 Write-ArsSetupCheckpoint 'registration-ready'
 Write-ArsSetupCheckpoint 'completed'
 $setupCompleted=$true
 # Local channel discovery is distinct from exact owner-approved publication.
 # Normal setup does not download a release or require internet access.
 $implicitFeedIdentity=$false
 $feedSummary='Software updates are not configured by this setup.'
 # Bind normal discovery registration to its own verified package identity.
 # A matching publication is required only for explicit release approval.
 if (-not ($ApprovedFeedVersion -or $ApprovedFeedCommit -or $ApprovedWindowsOnlyFeed)) {
  try {
   $releasePath=Join-Path $root 'PILOT-RELEASE.json'
   $packagePath=Join-Path $root 'package.json'
   Assert-ArsPlainPath $releasePath
   Assert-ArsPlainPath $packagePath
   $release=Get-Content -LiteralPath $releasePath -Raw | ConvertFrom-Json
   $package=Get-Content -LiteralPath $packagePath -Raw | ConvertFrom-Json
   if ($release.status -cne 'acceptance-only' -or $release.liveUpdatesApproved -ne $false -or $release.commit -cnotmatch '^[a-f0-9]{40}$' -or $package.version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {throw 'Package release identity unavailable.'}
   $ApprovedFeedVersion=[string]$package.version
   $ApprovedFeedCommit=[string]$release.commit
   $ApprovedWindowsOnlyFeed=$true
   $implicitFeedIdentity=$true
  } catch {
   $feedSummary='Software update identity could not be verified. No feed configuration was requested.'
  }
 }
 if ($ApprovedFeedVersion -or $ApprovedFeedCommit -or $ApprovedWindowsOnlyFeed) {
  if ($ApprovedFeedVersion -cmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -and $ApprovedFeedCommit -cmatch '^[a-f0-9]{40}$') {
   try {
    $node=Resolve-ArsPlainNodeExecutable
    $provision=Join-Path $root 'scripts/provision-windows-update-feed.mjs'
    Assert-ArsPlainPath $provision
    if ($implicitFeedIdentity) {
     Set-ArsProgress 4 'Registering the official signed update channel...'
     $raw=@(& $node $provision '--configure-discovery')
     if ($LASTEXITCODE -ne 0) {throw 'Official channel registration unavailable.'}
     $receipt=($raw -join [Environment]::NewLine)|ConvertFrom-Json
     if ($receipt.configured -ne $true -or $receipt.discoveryOnly -ne $true -or $receipt.publicationVerified -ne $false -or $receipt.archivesVerified -ne $false -or $receipt.activationAllowed -ne $false) {throw 'Invalid channel registration result.'}
     $feedSummary='Official update channel registered. Signed update checks can run when internet is available. No update has been installed.'
    } else {
     # Explicit publication approval still requires the exact signed archive.
     $arguments=@($provision,$ApprovedFeedVersion,$ApprovedFeedCommit,'PROVISION VERIFIED WINDOWS FEED')
     if ($ApprovedWindowsOnlyFeed) {$arguments+='--windows-only'}
     Set-ArsProgress 4 'Verifying approved signed update publication...'
     $raw=@(& $node @arguments)
     if ($LASTEXITCODE -ne 0) {throw 'Approved publication could not be verified.'}
     $receipt=($raw -join [Environment]::NewLine)|ConvertFrom-Json
     if ($receipt.configured -ne $true -or $receipt.activationAllowed -ne $false -or $receipt.version -cne $ApprovedFeedVersion -or $receipt.commit -cne $ApprovedFeedCommit) {throw 'Invalid provisioning result.'}
     $feedSummary='Approved signed update feed verified and configured. Live activation remains locked.'
    }
   } catch {
    $feedSummary='Software updates could not be configured. Offline billing remains available; contact RS Nextward if this persists.'
   }
  } else {
   $feedSummary='Software update approval is incomplete. No feed configuration was requested.'
  }
 }
 Set-ArsProgress 5 'Setup steps completed.'
 if (Show-ArsSetupPage 'Installation completed' ('TEST installation ready. Open the app to check startup and create your first administrator or review recovery options.'+"`r`n`r`n"+'To open it later, use the ARS Distributors shortcut. Maintenance Center is in the Start menu.'+"`r`n`r`n"+$feedSummary+$mailSummary+"`r`n`r`n"+'Installed in: '+$root) 'Open app') {
  Start-Process -FilePath (Join-Path $env:WINDIR 'System32\wscript.exe') -ArgumentList ('"'+(Join-Path $root 'Launch-Hardware-POS.vbs')+'"')
 }
} catch {
 $failureMessage=$_.Exception.Message
 if ($script:lastSetupCheckpoint) {
  $failureMessage+="`r`n`r`nRecovery reference: "+$script:setupAttemptId+" / "+$script:lastSetupCheckpoint+". Existing credentials and database must be retained."
 }
 if (Get-Command Close-ArsProgress -ErrorAction SilentlyContinue) { Close-ArsProgress }
 if (Get-Command Show-ArsSetupPage -ErrorAction SilentlyContinue) {
  [void](Show-ArsSetupPage 'Setup could not complete' ($failureMessage+"`r`n`r`nDo not delete existing databases or installation files. Contact RS Nextward support if the problem persists.") 'Close')
 } else { [void][System.Windows.Forms.MessageBox]::Show($failureMessage,$title,'OK','Error') }
 exit 1
} finally {
 if (Get-Command Close-ArsProgress -ErrorAction SilentlyContinue) { Close-ArsProgress }
 if ($owned) { $mutex.ReleaseMutex() }
 $mutex.Dispose()
}
# Only the native launcher understands this completion signal. A direct or
# reboot-resumed wizard keeps its normal exit behavior. Never signal cleanup
# if the source itself became the permanent installation.
if ($setupCompleted -and $nativeStaging -and $nativeStaging -ieq $setupSource -and $root -ine $setupSource -and -not $root.StartsWith((Split-Path -Parent $setupSource)+'\',[StringComparison]::OrdinalIgnoreCase)) {exit 23}
