# Windows uninstall planning and opt-in recovery rehearsal.
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
. (Join-Path $PSScriptRoot 'windows-uninstall-backup-review.ps1')
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
. (Join-Path $PSScriptRoot 'windows-desktop-registration.ps1')
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
function Get-ArsUninstallPreview([string]$project,[string]$state) {
 foreach ($dir in @($project,$state,(Join-Path $state 'desktop-control'))) {
  Assert-ArsPlainPath $dir
  if (-not (Get-Item -LiteralPath $dir -Force).PSIsContainer) { throw 'Invalid installation directory.' }
 }
 $project=[IO.Path]::GetFullPath($project).TrimEnd('\')
 $state=[IO.Path]::GetFullPath($state).TrimEnd('\')
 if ($project -ieq $state -or $project.StartsWith($state+'\',[StringComparison]::OrdinalIgnoreCase) -or $state.StartsWith($project+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Application and permanent state must be independent.' }
 $registered=$false
 $storage=$project
 if ((Test-Path -LiteralPath (Join-Path $state 'runtime-registration.json')) -or (Test-Path -LiteralPath (Join-Path $state 'runtime'))) {
  $storage=Get-ArsRegisteredPermanentRuntime $project $state
  $registered=$true
 }
 foreach ($name in @('dist/server.cjs','dist/index.html')) {
  $path=Join-Path $project $name
  Assert-ArsPlainPath $path
  if ((Get-Item -LiteralPath $path -Force).PSIsContainer) { throw 'Invalid installation file.' }
 }
 $config=Join-Path $storage '.env.local'
 Assert-ArsPlainPath $config
 if ((Get-Item -LiteralPath $config -Force).PSIsContainer) {throw 'Invalid runtime configuration.'}
 foreach ($name in @('uploads','backups')) {
  $path=Join-Path $storage $name
  Assert-ArsPlainPath $path
  if (-not (Get-Item -LiteralPath $path -Force).PSIsContainer) { throw 'Invalid business storage directory.' }
 }
 $markers=@('maintenance.json','maintenance-shutdown.json','activation.json','runtime-active.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-activation-interrupted.json','runtime-migration-interrupted.json','handoff-pending.json','switch-journal.json','repair-interrupted.json','installed-update-pending.json','runtime-switch-pending.json')
 if (@(Get-ChildItem -LiteralPath (Join-Path $state 'desktop-control') -Force -ErrorAction Stop | Where-Object Name -in $markers).Count) { throw 'Resolve maintenance evidence before removal planning.' }
 # A verified registered runtime is a storage location observation, not
 # evidence of exclusive ownership or a completed final uninstall backup.
 [ordered]@{schema=1;kind='windows-uninstall-preview';installation=$project;retainedState=$state;businessStorage=$storage;registeredRuntimeMatched=$registered;businessStorageInsideApplication=(-not $registered);permanentStorageSeparationVerified=$false;installationOwnershipCertified=$false;backupVerified=$false;applicationRemovalAllowed=$false;serviceRemovalAllowed=$false;databaseDeletionAllowed=$false;uninstalled=$false}
}
function Show-ArsUninstallPreview([string]$project) {
 # Opening a read-only preview requires no confirmation. Any later
 # shutdown or backup rehearsal retains its own explicit approval.
 try {
  $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
  $control=Join-Path $state 'desktop-control'
  Assert-ArsPlainPath $control
  if (Test-Path -LiteralPath (Join-Path $control 'maintenance.json')) {
   if ((Test-Path -LiteralPath (Join-Path $state 'runtime-registration.json')) -or (Test-Path -LiteralPath (Join-Path $state 'runtime'))) {
    $null=Show-ArsSetupPage 'Maintenance review required' 'A maintenance hold is active. Return to Maintenance Center to review the retained evidence. Application removal remains disabled; no files or database were changed.' 'Close'
    return
   }
   if (-not (Show-ArsSetupPage 'Review existing protected backup' 'An existing maintenance hold was detected. Review its protected update recovery evidence. This does not certify a final uninstall backup or permit removal.' 'Select recovery')) { return }
   $picker=New-Object Windows.Forms.FolderBrowserDialog
   try {
    $picker.Description='Select managed update recovery folder'
    if ($picker.ShowDialog() -ne 'OK') { return }
    $folder=$picker.SelectedPath
   } finally { $picker.Dispose() }
   $null=Get-ArsUninstallBackupReview $project $folder
   $null=Show-ArsSetupPage 'Protected backup evidence matched' 'Existing protected update recovery evidence matched. Dedicated final uninstall backup and continuous writer protection are not yet certified. No removal performed.' 'Finish'
   return
  }
  $mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
  $owned=$false
  try {
   try { $owned=$mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned=$true;throw 'Interrupted maintenance requires review.' }
   if (-not $owned) { throw 'Maintenance is active.' }
   $plan=Get-ArsUninstallPreview $project $state
  } finally {
   if ($owned) { $mutex.ReleaseMutex() }
   $mutex.Dispose()
  }
 } catch {
  $null=Show-ArsSetupPage 'Removal planning blocked' 'Installation or business storage could not be verified. All files remain unchanged. Contact RS Nextward support.' 'Close'
  return
 }
 $message="Application: "+$plan.installation+[Environment]::NewLine+"Business storage: "+$plan.businessStorage
 try {
  $null=Review-ArsInstallationIdentity $project $state
  $null=Review-ArsDesktopRegistration $project $state ([Environment]::GetFolderPath('DesktopDirectory')) ([Environment]::GetFolderPath('Programs'))
  $identity='Fresh-install application and desktop registration matched. Exclusive ownership is not certified.'
  $verifiedIdentity=$true
 } catch {
  $identity='Fresh-install identity missing or changed. No removal permitted.'
  $verifiedIdentity=$false
 }
 # The legacy rehearsal uses project-local uploads and credentials.
 # Never stop a registered permanent-runtime installation for that path.
 if ($plan.registeredRuntimeMatched -eq $true) {
  $null=Show-ArsSetupPage 'Uninstall review' ($message+[Environment]::NewLine+[Environment]::NewLine+'Registered business storage is separate from the application. '+$identity+[Environment]::NewLine+[Environment]::NewLine+'Application removal is not enabled. A final backup and permanent-runtime removal procedure must be verified first. Invoices, database, uploaded files and backups remain unchanged. Billing has not been stopped.' ) 'Close'
  return
 }
 if ($verifiedIdentity -and (Show-ArsSetupPage 'Protected recovery rehearsal' 'Save open work before continuing. Starting this rehearsal stops the POS, blocks startup, creates a recovery backup, and restores it into a disposable database. The POS stays stopped for maintenance review after the test.' 'Stop POS and run rehearsal')) {
  try {
   . (Join-Path $PSScriptRoot 'windows-continuous-recovery-rehearsal.ps1')
   $result=Invoke-ArsContinuousRecoveryRehearsal $project 'STOP POS FOR UNINSTALL BACKUP'
   $folder=Join-Path (Join-Path $state 'uninstall-recovery') $result.uninstallId
   $null=Show-ArsSetupPage 'Isolated restore verified' ('Recovery evidence is saved here:'+[Environment]::NewLine+$folder+[Environment]::NewLine+[Environment]::NewLine+'The POS is held for maintenance review. Application removal is locked.') 'Finish'
  } catch {
   $null=Show-ArsSetupPage 'Recovery rehearsal could not finish' 'Open the Maintenance Center to review the current state before reopening the POS. Any recovery evidence created by the rehearsal is retained.' 'Close'
  }
  return
 }
 $null=Show-ArsSetupPage 'Removal is not yet enabled' ($message+[Environment]::NewLine+[Environment]::NewLine+$identity+[Environment]::NewLine+[Environment]::NewLine+'Permanent storage separation, verified final backup, installation ownership and service shutdown are required. Permanent business data deletion is disabled. No application, service, file or database was removed.') 'Finish'
}
