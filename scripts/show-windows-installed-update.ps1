# Native graphical installer; independent of the browser POS.
param([string]$RegisteredOriginalProject='',[string]$ExpectedPreparedVersion='')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$operationScripts=$PSScriptRoot
$title='RS Nextward | ARS Distributors Update'
$installationStarted=$false
$script:arsUpdateFailure=$null
if ($ExpectedPreparedVersion -and $ExpectedPreparedVersion -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {exit 1}
function Show-ArsUpdateChoice([string]$version,[bool]$onClose,[string]$notes='') {
 $dialog=New-Object Windows.Forms.Form
 try {
  $dialog.Text='ARS Distributors | Software update'
  $dialog.StartPosition='CenterScreen'
  $dialog.FormBorderStyle='FixedDialog'
  $dialog.MaximizeBox=$false
  $dialog.MinimizeBox=$false
  $dialog.AutoScaleMode='Dpi'
  $dialog.AutoSize=$true
  $dialog.AutoSizeMode='GrowAndShrink'
  $dialog.BackColor=[Drawing.Color]::White
  $dialog.Font=New-Object Drawing.Font('Segoe UI',10)
  $panel=New-Object Windows.Forms.FlowLayoutPanel
  $panel.AutoSize=$true
  $panel.AutoSizeMode='GrowAndShrink'
  $panel.FlowDirection='TopDown'
  $panel.WrapContents=$false
  $panel.Padding=New-Object Windows.Forms.Padding(18)
  $dialog.Controls.Add($panel)
  $heading=New-Object Windows.Forms.Label
  $heading.AutoSize=$true
  $heading.ForeColor=[Drawing.Color]::FromArgb(16,33,59)
  $heading.Font=New-Object Drawing.Font('Segoe UI',13,[Drawing.FontStyle]::Bold)
  $heading.Text="Install ARS Distributors ${version}?"
  $heading.BackColor=[Drawing.Color]::FromArgb(16,39,69)
  $heading.ForeColor=[Drawing.Color]::White
  $heading.Padding=New-Object Windows.Forms.Padding(18,14,18,14)
  $heading.MinimumSize=New-Object Drawing.Size(470,0)
  $panel.Controls.Add($heading)
  $note=New-Object Windows.Forms.Label
  $note.AutoSize=$true
  $note.MaximumSize=New-Object Drawing.Size(470,0)
  $note.Margin=New-Object Windows.Forms.Padding(3,12,3,14)
  $laterText=if ($onClose) {'Later closes ARS without installing.'} else {'Later leaves your current version unchanged.'}
  $note.Text="Finish all invoices and payments first.`n`nBilling will pause while ARS backs up your records, checks the backup and installs the update. ARS will restart and check that billing is ready.`n`nKeep the computer on until the update finishes.`n$laterText"
  if ($version -ceq '1.1.15' -and -not $notes) {$notes="New: Compact customer list and quick actions.`nImproved: Invoice email status and update progress.`nFixed: Stale email status after contact changes."}
  if ($version -ceq '1.1.18' -and -not $notes) {$notes="Clearer invoice and payment rows, searchable cheque timelines, and simplified payment receipts."}
  if ($version -ceq '1.1.17' -and -not $notes) {$notes="Customer cheque history, payment shortcuts, shorter receipt numbers and clearer invoice balances."}
  if ($version -ceq '1.1.16' -and -not $notes) {$notes="New payment history and cheque tracking. Improved forms and receivables. Zero credit limits prevent new credit sales."}
  if ($notes) {
   $note.UseMnemonic=$false
   $note.Text="What's new`n"+$notes.Substring(0,[Math]::Min(320,$notes.Length))+"`n`n"+$note.Text
  }
  $panel.Controls.Add($note)
  $buttons=New-Object Windows.Forms.FlowLayoutPanel
  $buttons.AutoSize=$true
  $buttons.AutoSizeMode='GrowAndShrink'
  $buttons.WrapContents=$false
  $later=New-Object Windows.Forms.Button
  $later.Text='Later'
  $later.DialogResult='Cancel'
  $now=New-Object Windows.Forms.Button
  $now.Text='Update now'
  $now.DialogResult='OK'
  $now.FlatStyle='Flat'
  $now.FlatAppearance.BorderSize=0
  $now.Font=New-Object Drawing.Font('Segoe UI',10,[Drawing.FontStyle]::Bold)
  $now.UseVisualStyleBackColor=$false
  $now.BackColor=[Drawing.Color]::FromArgb(251,191,36)
  foreach ($button in @($later,$now)) {
   $button.AutoSize=$true
   $button.Padding=New-Object Windows.Forms.Padding(18,6,18,6)
   $buttons.Controls.Add($button)
  }
  $panel.Controls.Add($buttons)
  $dialog.CancelButton=$later
  $dialog.Add_Shown({[void]$later.Focus()})
  return ($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK)
 } finally {$dialog.Dispose()}
}
function Test-ArsUpdateOutcome($completed,[string]$requested,[string]$previous) {
 $r=$completed.result
 if ($completed.exitCode -ne 0 -or $completed.failure -or $r.schema -ne 1 -or $r.type -cne 'result' -or $r.mode -cne 'install' -or $r.operationalReady -isnot [bool] -or -not $r.operationalReady -or $r.version -isnot [string] -or $r.status -isnot [string]) {return $false}
 return (($r.status -ceq 'completed' -and $r.version -ceq $requested) -or ($r.status -ceq 'rolled-back' -and $r.version -ceq $previous))
}
try {
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 if ($RegisteredOriginalProject) {
  . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
  if ([IO.Path]::GetFullPath($RegisteredOriginalProject) -ine $RegisteredOriginalProject) {throw 'Invalid registered update origin.'}
  Assert-ArsPlainPath $RegisteredOriginalProject
  $null=Get-ArsRegisteredPermanentRuntime $RegisteredOriginalProject $state
  $root=$RegisteredOriginalProject
  $operationScripts=Join-Path $root 'scripts'
  Assert-ArsPlainPath $operationScripts
 }
 $entry=Join-Path $operationScripts 'installed-coordinator-entry.mjs'
 Assert-ArsPlainPath $entry
 $node=(Resolve-ArsPlainNodeExecutable)
 Assert-ArsPlainPath $node
 $statusEntry=Join-Path $operationScripts 'windows-update-status.mjs'
 Assert-ArsPlainPath $statusEntry
 $raw=@(& $node $statusEntry)
 if ($LASTEXITCODE -ne 0) {throw 'Installed update status unavailable.'}
 $status=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($status.schema -ne 1 -or $status.type -cne 'windows-update-status' -or $status.installationEnabled -isnot [bool]) {throw 'Invalid update status.'}
 if ($ExpectedPreparedVersion -and ($status.state -cne 'available' -or $status.version -cne $ExpectedPreparedVersion -or -not $status.installationEnabled)) {exit 10}
 $message='Installed version: '+$status.installedVersion+[Environment]::NewLine+[Environment]::NewLine
 $message+=switch ($status.state) {
  'unconfigured' {switch ($status.configurationIssue) {
   'missing-feed' {'The signed update feed has not been configured. RS Nextward must publish and verify a signed release first.'}
   'missing-trust' {'The installed signing public key is missing. Contact RS Nextward.'}
   default {'The trusted update configuration is invalid. Contact RS Nextward.'}
  }}
  'available' {'Signed version '+$status.version+' is available. The Maintenance Center can prepare and install it when activation is enabled.'}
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
 $version=[string]$status.version
 if (-not (Show-ArsUpdateChoice $version ([bool]$ExpectedPreparedVersion) ([string]$status.notes))) {
  if ($ExpectedPreparedVersion) {exit 10}
  return
 }
 function Invoke-ArsUpdateWorker([string]$Arguments,[string]$InitialLabel) {
  $progress=New-Object Windows.Forms.Form;$progress.Text=$title;$progress.Size=New-Object Drawing.Size(560,210);$progress.StartPosition='CenterScreen';$progress.ControlBox=$false
  $stage=New-Object Windows.Forms.Label;$stage.SetBounds(20,20,510,55);$stage.Text=$InitialLabel
  $bar=New-Object Windows.Forms.ProgressBar;$bar.SetBounds(20,95,510,20);$bar.Style='Marquee'
  $progress.ClientSize=New-Object Drawing.Size(560,260)
  $progress.BackColor=[Drawing.Color]::White
  $progress.Font=New-Object Drawing.Font('Segoe UI',10)
  $banner=New-Object Windows.Forms.Label
  $banner.SetBounds(0,0,560,64)
  $banner.BackColor=[Drawing.Color]::FromArgb(16,39,69)
  $banner.ForeColor=[Drawing.Color]::FromArgb(255,200,49)
  $banner.Font=New-Object Drawing.Font('Segoe UI',13,[Drawing.FontStyle]::Bold)
  $banner.TextAlign='MiddleLeft'
  $banner.Text='    ARS Distributors    /    Update '+$version
  $phase=New-Object Windows.Forms.Label
  $phase.SetBounds(24,82,354,32)
  $elapsedLabel=New-Object Windows.Forms.Label
  $elapsedLabel.SetBounds(380,82,156,32)
  $elapsedLabel.TextAlign='MiddleRight'
  $elapsedLabel.ForeColor=[Drawing.Color]::SlateGray
  $elapsedClock=[Diagnostics.Stopwatch]::StartNew()
  $phase.Font=New-Object Drawing.Font('Segoe UI',12,[Drawing.FontStyle]::Bold)
  $phase.Text=if ($installationStarted) {'Installation checks'} else {'Preparing your update'}
  $stage.SetBounds(24,117,512,45)
  $stage.UseMnemonic=$false
  $bar.SetBounds(24,168,512,12)
  $bar.MarqueeAnimationSpeed=28
  $hint=New-Object Windows.Forms.Label
  $hint.SetBounds(24,198,512,44)
  $hint.ForeColor=[Drawing.Color]::SlateGray
  $hint.Text='Keep this PC on. ARS will check the backup and restart automatically.'
  $progress.Controls.AddRange(@($banner,$phase,$stage,$bar,$hint,$elapsedLabel))
  $info=New-Object Diagnostics.ProcessStartInfo
  $info.FileName=$node;$info.Arguments=$Arguments
  $info.WorkingDirectory=$root;$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true
  foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID','ARS_RUNTIME_ROOT')) {$info.EnvironmentVariables.Remove($key)}
  $worker=$null;$final=$null;$failure=$null
  try {
   $worker=[Diagnostics.Process]::Start($info)
   $progress.Show()
   $lineTask=$worker.StandardOutput.ReadLineAsync()
   while ($true) {
    [Windows.Forms.Application]::DoEvents()
    $elapsedLabel.Text='Elapsed '+$elapsedClock.Elapsed.ToString('hh\:mm\:ss')
    if (-not $lineTask.IsCompleted) {Start-Sleep -Milliseconds 80;continue}
    $line=$lineTask.GetAwaiter().GetResult()
    if ($null -eq $line) {break}
    if ($line.Length -le 65536) {
     try {
      $event=$line|ConvertFrom-Json
      if ($event.schema -eq 1 -and $event.type -ceq 'progress' -and $event.label -is [string] -and $event.label.Length -lt 200) {
       $stage.Text=$event.label
       $bar.Style='Marquee'
       $phase.Text=switch -Regex ([string]$event.stage) {
        '^creating-final-backup$' {'Backing up business data'}
        '^verifying-final-compatibility$' {'Testing the backup'}
        '^(switching-release|verifying-candidate|retaining-restart-evidence|closing-maintenance)$' {'Installing the update'}
        '^(rolling-back|verifying-previous|recovering)$' {'Restoring the previous version'}
        '^(restarting-pos|complete)$' {'Restarting and checking billing'}
        default {if ($installationStarted) {'Safety checks'} else {'Preparing the update'}}
       }
       if ($event.label -ceq 'Downloading update') {
        $phase.Text='Downloading'
        if ($null -ne $event.percent -and [string]$event.percent -cmatch '^(100|[0-9]{1,2})$') {
         $bar.Style='Continuous'
         $bar.Value=[int]$event.percent
         $phase.Text='Downloading   '+$event.percent+'%'
        }
       }
      }
      if ($event.schema -eq 1 -and $event.type -ceq 'result') {$final=$event}
      if ($event.schema -eq 1 -and $event.type -ceq 'error' -and $event.code -cin @('ARS-REVIEW-TIMEOUT','ARS-REVIEW-OUTPUT-LIMIT','ARS-REVIEW-FAILED','ARS-UPDATE-BLOCKED','ARS-PREP-BLOCKED','ARS-PREP-RUNTIME','ARS-PREP-INPUTS','ARS-PREP-SIGNATURE','ARS-PREP-MANIFEST','ARS-PREP-CHECKSUM','ARS-PREP-EXTRACTION','ARS-PREP-DEPENDENCIES','ARS-PREP-BUILD','ARS-PREP-FINGERPRINT') -and $event.stage -cin @('initialization','checking-prerequisites','checking-release-pair','checking-compatibility-images','preparing-compatibility-images','preflight-reviewed','verifying-releases','stopping-billing','recovering','creating-final-backup','verifying-final-compatibility','switching-release','verifying-candidate','rolling-back','verifying-previous','retaining-restart-evidence','closing-maintenance','restarting-pos','complete','preparation-prerequisites','preparation-signature','preparation-download','preparation-extraction','preparation-build')) {
       $failure=[pscustomobject]@{code=$event.code;stage=$event.stage}
      }
     } catch {}
    }
    $lineTask=$worker.StandardOutput.ReadLineAsync()
   }
   $worker.WaitForExit()
   return [pscustomobject]@{exitCode=$worker.ExitCode;result=$final;failure=$failure}
  } finally {$progress.Close();$progress.Dispose();if ($worker) {$worker.Dispose()}}
 }
 $prepEntry=Join-Path $operationScripts 'windows-prepare-offered-update.mjs'
 Assert-ArsPlainPath $prepEntry
 $prepared=Invoke-ArsUpdateWorker ('"'+$prepEntry+'" '+$version) 'Preparing the verified update. Billing is not being stopped.'
 if ($prepared.exitCode -ne 0 -or $prepared.result.schema -ne 1 -or $prepared.result.mode -cne 'prepare' -or $prepared.result.version -cne $version -or $prepared.result.prepared -ne $true -or $prepared.result.activationAllowed -ne $false -or $prepared.result.operationalReady -ne $false) {
  if ($prepared.failure) {$script:arsUpdateFailure=$prepared.failure}
  throw 'Update preparation was not verified.'
 }
 # Recheck the offer before the protected coordinator accepts the exact version.
 $raw=@(& $node $statusEntry)
 if ($LASTEXITCODE -ne 0) {throw 'Installed update status unavailable.'}
 $latest=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($latest.schema -ne 1 -or $latest.type -cne 'windows-update-status' -or $latest.installationEnabled -ne $true -or $latest.state -cne 'available' -or $latest.version -cne $version -or $latest.installedVersion -cne $status.installedVersion) {throw 'The signed update offer changed.'}
 $installationStarted=$true
 $completed=Invoke-ArsUpdateWorker ('"'+$entry+'" --install '+$version+' --confirmation "INSTALL VERIFIED UPDATE"') 'Checking prerequisites. Do not shut down the computer.'
 $final=$completed.result
 $success=Test-ArsUpdateOutcome $completed $version $status.installedVersion
 if ($success) {
  $text=if ($final.status -ceq 'completed') {'Update installed: '+$final.version} else {'Update not installed. ARS restored your previous version: '+$final.version}
  if ($final.status -ceq 'completed') {
   $done=New-Object Windows.Forms.Form
   try {
    $done.Text=$title
    $done.StartPosition='CenterScreen'
    $done.FormBorderStyle='FixedDialog'
    $done.ClientSize=New-Object Drawing.Size(460,206)
    $done.BackColor=[Drawing.Color]::FromArgb(16,39,69)
    $done.MaximizeBox=$false
    $done.MinimizeBox=$false
    $ok=New-Object Windows.Forms.Label
    $ok.SetBounds(16,18,428,164)
    $ok.TextAlign='MiddleCenter'
    $ok.ForeColor=[Drawing.Color]::White
    $ok.Font=New-Object Drawing.Font('Segoe UI',15,[Drawing.FontStyle]::Bold)
    $ok.Text=([char]0x2713).ToString()+"  "+$text+"`n`nBilling readiness verified."
    $done.Controls.Add($ok)
    $done.Show()
    $clock=[Diagnostics.Stopwatch]::StartNew()
    while ($done.Visible -and $clock.ElapsedMilliseconds -lt 2800) {
     if ([Windows.Forms.SystemInformation]::IsMenuAnimationEnabled) {$done.Opacity=[Math]::Min(1.0,$clock.ElapsedMilliseconds/240.0)}
     [Windows.Forms.Application]::DoEvents()
     Start-Sleep -Milliseconds 25
    }
   } finally {$done.Dispose()}
  } else {
   [void][Windows.Forms.MessageBox]::Show($text+'. Billing readiness verified.',$title,'OK','Information')
  }
 } else {
  if ($completed.failure) {$script:arsUpdateFailure=$completed.failure}
  throw 'Update did not report verified operational readiness.'
 }
} catch {
 if (Get-Command Write-ArsDesktopFailure -ErrorAction SilentlyContinue) {Write-ArsDesktopFailure 'update' $(if ($installationStarted) {'operation'} else {'review'})}
 $warning=if ($installationStarted) {'ARS could not confirm the update. Do not repeat a sale or payment. Contact RS Nextward. Review retained maintenance evidence before restarting the POS.'} else {'Update status or preparation could not be reviewed. No live installation was requested. Contact RS Nextward if this persists.'}
 if ($script:arsUpdateFailure) {
  $warning+=[Environment]::NewLine+[Environment]::NewLine+'Support reference: '+$script:arsUpdateFailure.code+[Environment]::NewLine+'Stage: '+$script:arsUpdateFailure.stage
 }
 [void][Windows.Forms.MessageBox]::Show($warning,$title,'OK','Warning')
 if ($ExpectedPreparedVersion) {exit 1}
}
