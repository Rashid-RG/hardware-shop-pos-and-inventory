# Graphical access to the registered original maintenance toolkit from a
# selected signed POS release. Does not replace shortcuts, scripts or receipts.
$ErrorActionPreference='Stop'
$title='RS Nextward | ARS Distributors Maintenance Center'
$form=$null
$windowMutex=$null
$ownsWindow=$false
$maintenanceStarted=$false
try {
 Add-Type -AssemblyName System.Windows.Forms
 Add-Type -AssemblyName System.Drawing
 if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne [Threading.ApartmentState]::STA) {throw 'STA required.'}
 $windowMutex=New-Object Threading.Mutex($false,'Local\ARSDistributorMaintenanceBridge')
 try {$ownsWindow=$windowMutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$ownsWindow=$true}
 if (-not $ownsWindow) {
  [void][Windows.Forms.MessageBox]::Show('Maintenance Center is already opening. Select it from the taskbar.',$title,'OK','Information')
  return
 }
 $form=New-Object Windows.Forms.Form
 $form.Text=$title;$form.ClientSize=New-Object Drawing.Size(470,124)
 $form.StartPosition='CenterScreen';$form.FormBorderStyle='FixedDialog';$form.ControlBox=$false
 $label=New-Object Windows.Forms.Label
 $label.SetBounds(20,18,430,48)
 $label.Text='Opening the registered Maintenance Center. Verifying the original maintenance tools; billing data will not be changed.'
 $bar=New-Object Windows.Forms.ProgressBar;$bar.SetBounds(20,78,430,18);$bar.Style='Marquee'
 $form.Controls.AddRange(@($label,$bar))
 $form.Show();$form.Refresh()
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $registration=Join-Path $state 'runtime-registration.json'
 Assert-ArsPlainPath $registration
 $item=Get-Item -LiteralPath $registration -Force
 if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid registration.'}
 $registrationDigest=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash
 $r=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
 if ($r.project -isnot [string] -or $r.project -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($r.project) -ine $r.project) {throw 'Invalid registered installation path.'}
 $original=$r.project
 Assert-ArsPlainPath $original
 $runtime=Get-ArsRegisteredPermanentRuntime $original $state
 # Use the independent existing installation-identity verifier. The old
 # coordinator's trust root remains the original registered project.
 $null=Review-ArsInstallationIdentity $original $state
 $entry=Join-Path $original 'scripts\windows-maintenance-center.ps1'
 Assert-ArsPlainPath $entry
 $manifest=Get-Content -LiteralPath (Join-Path $original 'PILOT-FILES.json') -Raw|ConvertFrom-Json
 $entryProof=$manifest.PSObject.Properties['scripts/windows-maintenance-center.ps1']
 if (-not $entryProof -or $entryProof.Value.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash -ine $entryProof.Value.sha256) {throw 'Original maintenance entry differs.'}
 if ((Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash -cne $registrationDigest -or (Get-ArsRegisteredPermanentRuntime $original $state) -ine $runtime) {throw 'Registration changed.'}
 # No selected-release or recovery markers are removed, including during
 # an interrupted update. The original UI handles them itself.
 $form.Close();$form.Dispose();$form=$null
 $exe=Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
 Assert-ArsPlainPath $exe
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$exe;$info.Arguments='-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$entry+'"'
 $info.WorkingDirectory=$original;$info.UseShellExecute=$false;$info.CreateNoWindow=$true
 # The original toolkit independently resolves its registered runtime.
 $info.EnvironmentVariables.Remove('ARS_RUNTIME_ROOT')
 $info.EnvironmentVariables.Remove('NODE_OPTIONS')
 $info.EnvironmentVariables.Remove('NODE_PATH')
 $info.EnvironmentVariables.Remove('NODE_CHANNEL_FD')
 $info.EnvironmentVariables.Remove('NODE_UNIQUE_ID')
 $child=[Diagnostics.Process]::Start($info)
 if (-not $child) {throw 'Maintenance Center launch failed.'}
 $maintenanceStarted=$true
 try {
  $child.WaitForExit()
  if ($child.ExitCode -ne 0) {throw 'Maintenance Center did not complete.'}
 } finally {$child.Dispose()}
} catch {
 if ($form) {$form.Close();$form.Dispose();$form=$null}
 $warning=if ($maintenanceStarted) {'Maintenance Center did not complete normally. If an update was requested, retain its evidence and contact RS Nextward support before retrying. Do not reinstall or reset the database.'} else {'The registered Maintenance Center could not be verified or opened. Contact RS Nextward support. Do not reinstall or reset the database. No update was requested.'}
 [void][Windows.Forms.MessageBox]::Show($warning,$title,'OK','Warning')
} finally {
 if ($form) {$form.Dispose()}
 if ($ownsWindow -and $windowMutex) {$windowMutex.ReleaseMutex()}
 if ($windowMutex) {$windowMutex.Dispose()}
}
