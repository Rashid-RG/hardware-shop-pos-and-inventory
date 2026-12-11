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
 $declineText=if ($ExpectedPreparedVersion) {"`n`nChoose No to close ARS normally without installing."} else {""}
 # One explicit operator confirmation for the complete verified update.
 # Preparation is isolated; the coordinator independently checks all
 # prerequisites again before stopping billing or switching a release.
 if ([Windows.Forms.MessageBox]::Show(
  "Install ARS Distributors ${version}?`n`nFinish all open invoices first. The update will be downloaded, verified and prepared automatically. Billing will stop temporarily for a protected backup and installation.$declineText",
  $title,'YesNo','Question') -ne 'Yes') {if ($ExpectedPreparedVersion) {exit 10};return}
 function Invoke-ArsUpdateWorker([string]$Arguments,[string]$InitialLabel) {
  $progress=New-Object Windows.Forms.Form;$progress.Text=$title;$progress.Size=New-Object Drawing.Size(560,210);$progress.StartPosition='CenterScreen';$progress.ControlBox=$false
  $stage=New-Object Windows.Forms.Label;$stage.SetBounds(20,20,510,55);$stage.Text=$InitialLabel
  $bar=New-Object Windows.Forms.ProgressBar;$bar.SetBounds(20,95,510,20);$bar.Style='Marquee'
  $progress.Controls.AddRange(@($stage,$bar))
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
    if (-not $lineTask.IsCompleted) {Start-Sleep -Milliseconds 80;continue}
    $line=$lineTask.GetAwaiter().GetResult()
    if ($null -eq $line) {break}
    if ($line.Length -le 65536) {
     try {
      $event=$line|ConvertFrom-Json
      if ($event.schema -eq 1 -and $event.type -ceq 'progress' -and $event.label -is [string] -and $event.label.Length -lt 200) {$stage.Text=$event.label+' — do not shut down.'}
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
 $success=$completed.exitCode -eq 0 -and $final.mode -ceq 'install' -and $final.operationalReady -eq $true -and $final.status -cin @('completed','rolled-back')
 if ($success) {
  $text=if ($final.status -ceq 'completed') {'Update installed: '+$final.version} else {'Previous version recovered: '+$final.version}
  [void][Windows.Forms.MessageBox]::Show($text+'. Billing readiness verified.',$title,'OK','Information')
 } else {
  if ($completed.failure) {$script:arsUpdateFailure=$completed.failure}
  throw 'Update did not report verified operational readiness.'
 }
} catch {
 if (Get-Command Write-ArsDesktopFailure -ErrorAction SilentlyContinue) {Write-ArsDesktopFailure 'update' $(if ($installationStarted) {'operation'} else {'review'})}
 $warning=if ($installationStarted) {'Update operation failed. Review retained maintenance evidence before restarting the POS.'} else {'Update status or preparation could not be reviewed. No live installation was requested. Contact RS Nextward if this persists.'}
 if ($script:arsUpdateFailure) {
  $warning+=[Environment]::NewLine+[Environment]::NewLine+'Support reference: '+$script:arsUpdateFailure.code+[Environment]::NewLine+'Stage: '+$script:arsUpdateFailure.stage
 }
 [void][Windows.Forms.MessageBox]::Show($warning,$title,'OK','Warning')
 if ($ExpectedPreparedVersion) {exit 1}
}
