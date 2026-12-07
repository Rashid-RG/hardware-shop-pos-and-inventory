param([Parameter(Mandatory=$true)][string]$RecoveryId,[ValidateSet('','preparation-retry-review','protected-rollback-review','restart-closure-review')][string]$ReviewState='')
# Native graphical installer; independent of the browser POS.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$entry=Join-Path $PSScriptRoot 'installed-coordinator-entry.mjs'
$title='RS Nextward | ARS Distributors Update'
try {
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 Assert-ArsPlainPath $entry
 $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
 Assert-ArsPlainPath $node
 $raw=@(& $node $entry --capabilities)
 if ($LASTEXITCODE -ne 0) {throw 'Installed update capabilities unavailable.'}
 $cap=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($cap.schema -ne 1 -or $cap.type -cne 'capabilities' -or $cap.installationEnabled -ne $true) {
  [void][Windows.Forms.MessageBox]::Show('Live installation remains locked pending installed acceptance. You may continue preparing signed updates.',$title,'OK','Information')
  return
 }
 if ($RecoveryId -cnotmatch '^[a-f0-9]{32}$') {throw 'Invalid recovery ID.'}
 $diagnosis=switch -CaseSensitive ($ReviewState) {
  'preparation-retry-review' {'Update preparation needs to resume with a verified backup.'}
  'protected-rollback-review' {'An interrupted release switch needs protected rollback review.'}
  'restart-closure-review' {'A retained restart receipt needs verification.'}
  default {'A retained update needs recovery.'}
 }
 $question=$diagnosis+[Environment]::NewLine+[Environment]::NewLine+'Recover the retained update? The coordinator will reverify process exit, the database, backups and exact releases. No business database restore is authorized. Do not shut down the computer.'
 if ([Windows.Forms.MessageBox]::Show($question,$title,'YesNo','Question','Button2') -ne 'Yes') {return}
 $progress=New-Object Windows.Forms.Form;$progress.Text=$title;$progress.Size=New-Object Drawing.Size(560,210);$progress.StartPosition='CenterScreen';$progress.ControlBox=$false
 $stage=New-Object Windows.Forms.Label;$stage.SetBounds(20,20,510,55);$stage.Text='Checking prerequisites. Do not shut down the computer.'
 $bar=New-Object Windows.Forms.ProgressBar;$bar.SetBounds(20,95,510,20);$bar.Style='Marquee'
 $progress.Controls.AddRange(@($stage,$bar))
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$node;$info.Arguments='"'+$entry+'" --recover '+$RecoveryId+' --confirmation "RECOVER VERIFIED UPDATE"'
 $info.WorkingDirectory=$root;$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true
 foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID')) {$info.EnvironmentVariables.Remove($key)}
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
  $success=$worker.ExitCode -eq 0 -and $final.mode -ceq 'recover' -and $final.operationalReady -eq $true -and $final.status -cin @('completed','rolled-back')
 } finally {$progress.Close();$progress.Dispose();$worker.Dispose()}
 if ($success) {
  $text=if ($final.status -ceq 'completed') {'Update installed: '+$final.version} else {'Previous version recovered: '+$final.version}
  [void][Windows.Forms.MessageBox]::Show($text+'. Billing readiness verified.',$title,'OK','Information')
 } else {throw 'Update did not report verified operational readiness.'}
} catch {
 [void][Windows.Forms.MessageBox]::Show('Update unavailable or failed. Review retained maintenance evidence before restarting the POS.',$title,'OK','Warning')
}
