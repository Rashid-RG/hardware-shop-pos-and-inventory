# Graphical final backup after verified ordinary shutdown. Never activates a release.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
. (Join-Path $PSScriptRoot 'windows-switch-inspection.ps1')
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$releases=Join-Path $state 'prepared-releases'
$binding=Get-ArsInstalledLifecycleBinding $root $control
Assert-ArsAdapterDefaultControl $binding
$maintenanceDigest=Assert-ArsPreActivationCancellation $binding
Assert-ArsAdapterPlainPath $releases
$form=New-Object Windows.Forms.Form
$form.Text='RS Nextward | ARS Distributors'
$form.ClientSize=New-Object Drawing.Size(620,330)
$form.StartPosition='CenterScreen'
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$form.Font=New-Object Drawing.Font('Segoe UI',10)
$form.BackColor=[Drawing.Color]::White
$heading=New-Object Windows.Forms.Label
$heading.Font=New-Object Drawing.Font('Segoe UI',18,[Drawing.FontStyle]::Bold)
$heading.Text='Protected update backup'
$heading.SetBounds(24,18,572,40)
$form.Controls.Add($heading)
$versions=New-Object Windows.Forms.ComboBox
$versions.DropDownStyle='DropDownList'
$versions.SetBounds(24,70,572,30)
$form.Controls.Add($versions)
foreach ($dir in @(Get-ChildItem -LiteralPath $releases -Directory -Force | Sort-Object Name -Descending)) {
 if ($dir.Name -cmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$' -and $dir.Name -cne $binding.version -and -not ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {[void]$versions.Items.Add($dir.Name)}
}
if ($versions.Items.Count) {$versions.SelectedIndex=0}
$status=New-Object Windows.Forms.Label
$status.Text='Select a prepared release. Billing is stopped; PostgreSQL remains running. No update will be installed by this step.'
$status.SetBounds(24,115,572,80)
$form.Controls.Add($status)
$bar=New-Object Windows.Forms.ProgressBar
$bar.SetBounds(24,205,572,20)
$form.Controls.Add($bar)
$elapsed=New-Object Windows.Forms.Label
$elapsed.SetBounds(24,235,572,24)
$form.Controls.Add($elapsed)
$start=New-Object Windows.Forms.Button
$start.Text='Create final backup'
$start.SetBounds(24,278,220,36)
$start.Enabled=$versions.Items.Count -gt 0
$form.Controls.Add($start)
$close=New-Object Windows.Forms.Button
$close.Text='Close'
$close.SetBounds(470,278,126,36)
$form.Controls.Add($close)
$timer=New-Object Windows.Forms.Timer
$timer.Interval=250
$job=@{process=$null;stdout=$null;stderr=$null;watch=$null;version=$null;running=$false;completedId=$null}
$close.Add_Click({$form.Close()})
$form.Add_FormClosing({param($sender,$e) if ($job.running -and $e.CloseReason -eq [Windows.Forms.CloseReason]::UserClosing) {$e.Cancel=$true}})
$start.Add_Click({
 if ($job.running) {return}
 $version=[string]$versions.SelectedItem
 if ($version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$') {return}
 if ([Windows.Forms.MessageBox]::Show('Create and verify the final protected database and uploads backup? Confirm all billing is finished and no other database clients are writing. Maintenance will remain active.','ARS Distributors','YesNo','Question','Button2') -ne 'Yes') {return}
 try {
  if ((Assert-ArsPreActivationCancellation $binding) -cne $maintenanceDigest) {throw 'Shutdown evidence changed.'}
  $worker=Join-Path $PSScriptRoot 'prepare-windows-final-backup.ps1'
  Assert-ArsAdapterPlainPath $worker
  $psi=New-Object Diagnostics.ProcessStartInfo
  $psi.FileName=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $psi.Arguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$worker+'" -Version '+$version+' -Confirmation "FINAL BACKUP"'
  $psi.WorkingDirectory=$root
  $psi.UseShellExecute=$false
  $psi.CreateNoWindow=$true
  $psi.RedirectStandardOutput=$true
  $psi.RedirectStandardError=$true
  $job.version=$version
  $job.watch=[Diagnostics.Stopwatch]::StartNew()
  $job.process=[Diagnostics.Process]::Start($psi)
  $job.running=$true
  $job.stdout=$job.process.StandardOutput.ReadToEndAsync()
  $job.stderr=$job.process.StandardError.ReadToEndAsync()
  $versions.Enabled=$false
  $start.Enabled=$false
  $close.Enabled=$false
  $bar.Style='Marquee'
  $status.ForeColor=[Drawing.Color]::Black
  $status.Text='Creating and verifying the protected backup. Keep this window open. No percentage is available for this operation.'
  $timer.Start()
 } catch {
  if ($job.running) {
   $status.Text='Backup process started but monitoring is unavailable. Keep maintenance active and contact RS Nextward.'
   $versions.Enabled=$false;$start.Enabled=$false;$close.Enabled=$false
   $timer.Start()
  } else {
   $status.Text='Backup could not start. Maintenance remains active.'
   $status.ForeColor=[Drawing.Color]::DarkRed
  }
 }
})
$timer.Add_Tick({
 if (-not $job.running) {return}
 $elapsed.Text=('Elapsed: '+$job.watch.Elapsed.ToString('hh\:mm\:ss'))
 if (-not $job.process.HasExited -or ($job.stdout -and -not $job.stdout.IsCompleted) -or ($job.stderr -and -not $job.stderr.IsCompleted)) {return}
 $timer.Stop()
 try {
  if (-not $job.stdout -or -not $job.stderr) {throw 'Backup monitoring was incomplete.'}
  $out=$job.stdout.GetAwaiter().GetResult()
  $null=$job.stderr.GetAwaiter().GetResult()
  if ($job.process.ExitCode -ne 0) {throw 'Backup worker failed.'}
  $receipts=@($out -split '\r?\n' | Where-Object {$_ -cmatch '^ARS_FINAL_RECOVERY=[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$'})
  if ($receipts.Count -ne 1) {throw 'Missing unique final recovery receipt.'}
  $id=$receipts[0].Substring('ARS_FINAL_RECOVERY='.Length)
  if (-not $id.StartsWith($job.version+'-',[StringComparison]::Ordinal)) {throw 'Recovery version mismatch.'}
  $folder=Join-Path (Join-Path $state 'update-recovery') $id
  Assert-ArsAdapterPlainPath $folder
  $meta=(Read-ArsSwitchSnapshot (Join-Path $folder 'recovery.json')).record
  $receipt=Read-ArsSwitchSnapshot (Join-Path $folder 'protected-final-backup.json')
  if ($meta.schema -ne 1 -or $meta.version -cne $job.version -or $meta.maintenanceDigest -cne $maintenanceDigest -or $meta.protectedReceiptSha256 -cne $receipt.digest -or $meta.activationApproved -isnot [bool] -or $meta.activationApproved -or $receipt.record.backupSetVerified -isnot [bool] -or -not $receipt.record.backupSetVerified -or $receipt.record.activationAllowed -isnot [bool] -or $receipt.record.activationAllowed -or (Assert-ArsPreActivationCancellation $binding) -cne $maintenanceDigest) {throw 'Final backup evidence changed.'}
  $bar.Style='Blocks'
  $bar.Value=100
  $job.completedId=$id
  $close.Text='Continue'
  $status.ForeColor=[Drawing.Color]::DarkGreen
  $status.Text='Protected backup verified. Recovery ID: '+$id+'. Maintenance remains active; installation is not yet enabled.'
 } catch {
  $bar.Style='Blocks'
  $bar.Value=0
  $status.ForeColor=[Drawing.Color]::DarkRed
  $status.Text='Backup failed or could not be verified. Retain all recovery files. Maintenance remains active.'
 } finally {
  $job.running=$false
  $job.process.Dispose()
  $job.process=$null
  $close.Enabled=$true
 }
})
try {[void]$form.ShowDialog()} finally {$timer.Stop();$timer.Dispose();$form.Dispose()}
if ($job.completedId) {Write-Output $job.completedId}
