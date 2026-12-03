# Native graphical installer; independent of the browser POS.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$entry=Join-Path $PSScriptRoot 'installed-coordinator-entry.mjs'
$title='RS Nextward | ARS Distributors Update'
$installationStarted=$false
try {
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 Assert-ArsPlainPath $entry
 $node=(Resolve-ArsPlainNodeExecutable)
 Assert-ArsPlainPath $node
 $statusEntry=Join-Path $PSScriptRoot 'windows-update-status.mjs'
 Assert-ArsPlainPath $statusEntry
 $raw=@(& $node $statusEntry)
 if ($LASTEXITCODE -ne 0) {throw 'Installed update status unavailable.'}
 $status=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($status.schema -ne 1 -or $status.type -cne 'windows-update-status' -or $status.installationEnabled -isnot [bool]) {throw 'Invalid update status.'}
 $message='Installed version: '+$status.installedVersion+[Environment]::NewLine+[Environment]::NewLine
 $message+=switch ($status.state) {
  'unconfigured' {switch ($status.configurationIssue) {
   'missing-feed' {'The signed update feed has not been configured. RS Nextward must publish and verify a signed release first.'}
   'missing-trust' {'The installed signing public key is missing. Contact RS Nextward.'}
   default {'The trusted update configuration is invalid. Contact RS Nextward.'}
  }}
  'available' {'Signed version '+$status.version+' is available. Sign in as Super Admin and use Software Update in the POS to download and prepare it.'}
  'current' {'No newer signed version is available.'}
  default {'The configured feed could not be verified. Check internet access or contact RS Nextward.'}
 }
 if (-not $status.installationEnabled) {
  $message+=[Environment]::NewLine+[Environment]::NewLine+'Live installation remains locked pending installed acceptance. Checking updates does not stop billing or change the database.'
  [void][Windows.Forms.MessageBox]::Show($message,$title,'OK','Information')
  return
 }
 # Only the verified current offer is installable through this menu.
 # Retain old prepared folders for recovery; never offer them as updates.
 if ($status.state -cne 'available' -or $status.version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -or [version]$status.version -le [version]$status.installedVersion) {
  [void][Windows.Forms.MessageBox]::Show($message,$title,'OK','Information')
  return
 }
 $raw=@(& $node $entry --capabilities)
 if ($LASTEXITCODE -ne 0) {throw 'Installed update capabilities unavailable.'}
 $cap=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($cap.schema -ne 1 -or $cap.type -cne 'capabilities' -or $cap.installationEnabled -ne $true) {throw 'Installed activation remains blocked.'}
 $preparedRoot=Join-Path $state 'prepared-releases'
 if (-not (Test-Path -LiteralPath $preparedRoot -PathType Container)) {
  [void][Windows.Forms.MessageBox]::Show($message+[Environment]::NewLine+'No prepared update exists.',$title,'OK','Information')
  return
 }
 Assert-ArsPlainPath $preparedRoot
 $versions=@(Get-ChildItem -LiteralPath $preparedRoot -Directory -ErrorAction Stop|Where-Object {$_.Name -ceq $status.version -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)})
 if (-not $versions.Count) {
  [void][Windows.Forms.MessageBox]::Show($message+[Environment]::NewLine+'No prepared update exists.',$title,'OK','Information')
  return
 }
 $form=New-Object Windows.Forms.Form
 $form.Text=$title;$form.Size=New-Object Drawing.Size(540,240);$form.StartPosition='CenterScreen'
 $label=New-Object Windows.Forms.Label;$label.SetBounds(20,20,480,60)
 $label.Text='Select a prepared version. Finish all invoices before installation. Billing will stop temporarily for backup and compatibility verification.'
 $combo=New-Object Windows.Forms.ComboBox;$combo.SetBounds(20,85,480,32);$combo.DropDownStyle='DropDownList'
 foreach ($v in $versions) {[void]$combo.Items.Add($v.Name)}
 $combo.SelectedIndex=0
 $button=New-Object Windows.Forms.Button;$button.Text='Install verified update';$button.SetBounds(290,130,210,40);$button.DialogResult='OK'
 $form.Controls.AddRange(@($label,$combo,$button));$form.AcceptButton=$button
 if ($form.ShowDialog() -ne 'OK') {$form.Dispose();return}
 $version=[string]$combo.SelectedItem;$form.Dispose()
 if ($version -cne $status.version -or [version]$version -le [version]$status.installedVersion) {throw 'Invalid selected version.'}
 # The install button is explicit consent. The coordinator independently
 # rechecks every prerequisite and native mutex before shutting down.
 $progress=New-Object Windows.Forms.Form;$progress.Text=$title;$progress.Size=New-Object Drawing.Size(560,210);$progress.StartPosition='CenterScreen';$progress.ControlBox=$false
 $stage=New-Object Windows.Forms.Label;$stage.SetBounds(20,20,510,55);$stage.Text='Checking prerequisites. Do not shut down the computer.'
 $bar=New-Object Windows.Forms.ProgressBar;$bar.SetBounds(20,95,510,20);$bar.Style='Marquee'
 $progress.Controls.AddRange(@($stage,$bar))
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$node;$info.Arguments='"'+$entry+'" --install '+$version+' --confirmation "INSTALL VERIFIED UPDATE"'
 $info.WorkingDirectory=$root;$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true
 $info.EnvironmentVariables.Remove('NODE_OPTIONS');$info.EnvironmentVariables.Remove('NODE_PATH')
 $installationStarted=$true
 $worker=[Diagnostics.Process]::Start($info)
 $final=$null
 try {
  $progress.Show()
  $lineTask=$worker.StandardOutput.ReadLineAsync()
  while ($true) {
   [Windows.Forms.Application]::DoEvents()
   if (-not $lineTask.IsCompleted) {Start-Sleep -Milliseconds 80;continue}
   $line=$lineTask.GetAwaiter().GetResult()
   if ($null -eq $line) {break}
   if ($line.Length -le 65536) {
    try {
     $event=$line|ConvertFrom-Json
     if ($event.schema -eq 1 -and $event.type -ceq 'progress' -and $event.label -is [string] -and $event.label.Length -lt 200) {$stage.Text=$event.label+' — do not shut down.'}
     if ($event.schema -eq 1 -and $event.type -ceq 'result') {$final=$event}
    } catch {}
   }
   $lineTask=$worker.StandardOutput.ReadLineAsync()
  }
  $worker.WaitForExit()
  $success=$worker.ExitCode -eq 0 -and $final.mode -ceq 'install' -and $final.operationalReady -eq $true -and $final.status -cin @('completed','rolled-back')
 } finally {$progress.Close();$progress.Dispose();$worker.Dispose()}
 if ($success) {
  $text=if ($final.status -ceq 'completed') {'Update installed: '+$final.version} else {'Previous version recovered: '+$final.version}
  [void][Windows.Forms.MessageBox]::Show($text+'. Billing readiness verified.',$title,'OK','Information')
 } else {throw 'Update did not report verified operational readiness.'}
} catch {
 if (Get-Command Write-ArsDesktopFailure -ErrorAction SilentlyContinue) {Write-ArsDesktopFailure 'update' $(if ($installationStarted) {'operation'} else {'review'})}
 $warning=if ($installationStarted) {'Update operation failed. Review retained maintenance evidence before restarting the POS.'} else {'Update status or preparation could not be reviewed. No live installation was requested. Contact RS Nextward if this persists.'}
 [void][Windows.Forms.MessageBox]::Show($warning,$title,'OK','Warning')
}
