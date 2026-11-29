# Fresh Windows pilot preparation only. Never updates an existing installation.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$root = Split-Path -Parent $PSScriptRoot
$title = 'RS Nextward | ARS Distributors Setup'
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
   if ($exists) { Assert-ArsPlainPath $entry.path }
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
 $offlineEdition=(Test-Path -LiteralPath (Join-Path $root 'installer-runtime/offline-npm')) -and (Test-Path -LiteralPath (Join-Path $root 'installer-runtime/offline-postgres'))
 $welcomeMessage='Thank you for choosing RS Nextward.'+"\r\n\r\n"
 if ($offlineEdition) {
  $welcomeMessage+='Welcome to ARS Distributors offline setup. Application dependencies and PostgreSQL are included. Windows prerequisites may still require internet access, administrator permission or a restart.'
 } else {
  $welcomeMessage+='Welcome to ARS Distributors online setup. Setup checks Node.js and Docker Desktop and downloads missing requirements when needed. Keep your internet connection available.'
 }
 if (-not (Show-ArsSetupPage 'Welcome to Setup' $welcomeMessage 'Continue')) { return }
 Assert-FreshFiles
 [void](Get-ArsReleaseTrustBytes)
 $terms=Get-Content -LiteralPath (Join-Path $root 'docs\pilot-installation-terms.txt') -Raw -Encoding UTF8
 if (-not (Show-ArsSetupPage 'Installation agreement' ($terms -replace '\r?\n',"`r`n") 'Accept and continue' -Agreement)) { return }
 . (Join-Path $PSScriptRoot 'windows-prerequisites.ps1')
 Open-ArsProgress
 Set-ArsProgress 0 'Checking and preparing system prerequisites...'
 try { $prerequisitesReady=Install-ArsMissingPrerequisites } finally { Close-ArsProgress }
 if (-not $prerequisitesReady) { return }
 Assert-Fresh
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 $destination=Select-ArsSetupDestination
 if (-not $destination) { return }
 $recoveryDestination=Get-ArsRecoveryDestination $destination
 if ($recoveryDestination -ne $destination) {
  if (-not (Show-ArsSetupPage 'Recover interrupted installation' ("An earlier setup folder already exists. Setup can continue in a new, separate folder without modifying the earlier files or database."+[Environment]::NewLine+[Environment]::NewLine+"New location: "+$recoveryDestination) 'Use new folder')) { return }
  $destination=$recoveryDestination
 }
 if (-not (Show-ArsSetupPage 'Ready to install' ('Install permanently in: '+$destination+[Environment]::NewLine+'Setup copies verified files and prepares a fresh private database.') 'Install')) { return }
 Open-ArsProgress
 Set-ArsProgress 0 'Verifying database safety before copying files...'
 Assert-Fresh
 Set-ArsProgress 0 'Copying verified installation files...'
 Copy-ArsPilotRelease $root $destination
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
 $jwt=New-Secret
 $config=Join-Path $root '.env.local'
 $identity=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=New-Object Security.AccessControl.FileSecurity
 $acl.SetAccessRuleProtection($true,$false)
 $rule=New-Object Security.AccessControl.FileSystemAccessRule($identity,'FullControl','Allow')
 $acl.AddAccessRule($rule)
 $stream=[IO.File]::Open($config,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try {
  $stream.SetAccessControl($acl)
  $lines=@('ARS_WINDOWS_PILOT=1',"ARS_WINDOWS_DB_PASSWORD=$password","DATABASE_URL=postgresql://ars:$password@127.0.0.1:5433/hardware_pos_ars","JWT_SECRET=$jwt")
  $data=[Text.Encoding]::UTF8.GetBytes(($lines -join [Environment]::NewLine)+[Environment]::NewLine)
  $stream.Write($data,0,$data.Length)
 } finally { $stream.Dispose() }
 Write-ArsSetupCheckpoint 'credentials-created'
 if ($offlineEdition) { Set-ArsProgress 3 'Starting the bundled PostgreSQL database...' } else { Set-ArsProgress 3 'Preparing and starting PostgreSQL...' }
 # Separate Compose project and loopback-only port. No deletion on failure.
 Invoke-ArsSetupStage 'database'
 Write-ArsSetupCheckpoint 'database-ready'
 Set-ArsProgress 4 'Creating desktop and Start menu shortcuts...'
 # Create user shortcuts only if no existing shortcut would be overwritten.
 $desktop=[Environment]::GetFolderPath('DesktopDirectory')
 $programs=[Environment]::GetFolderPath('Programs')
 Assert-ArsRegistrationVacant $desktop $programs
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
 $trustStream=[IO.File]::Open((Join-Path $state 'release-signing-public.pem'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try { $trustStream.Write($trustBytes,0,$trustBytes.Length) } finally { $trustStream.Dispose() }
 . (Join-Path $PSScriptRoot 'windows-install-recovery-tools.ps1')
 Install-ArsRecoveryTools $root $state
 Write-ArsDesktopRegistration $root $state $desktop $programs
 Write-ArsInstallationIdentity $root $state
 Write-ArsSetupCheckpoint 'registration-ready'
 Write-ArsSetupCheckpoint 'completed'
 Set-ArsProgress 5 'Setup steps completed.'
 Close-ArsProgress
 if (Show-ArsSetupPage 'Installation completed' ('Thank you for choosing RS Nextward.'+"`r`n`r`n"+'Application files, database preparation and desktop shortcuts are ready.'+"`r`n`r`n"+'Installation location: '+$root+"`r`n`r`n"+'Launch ARS to verify application readiness and register the first administrator. The Maintenance Center is available from the Start menu. This remains an acceptance build.') 'Launch ARS') {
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
 if ($owned) { $mutex.ReleaseMutex() }
 $mutex.Dispose()
}
