# Windows Maintenance Center for diagnostics and explicitly approved maintenance tools.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$root=Split-Path -Parent $PSScriptRoot
$title='RS Nextward | ARS Distributor Maintenance Center'
. (Join-Path $PSScriptRoot 'windows-setup-ui.ps1')
. (Join-Path $PSScriptRoot 'windows-uninstall-preview.ps1')
. (Join-Path $PSScriptRoot 'windows-repair-activation-plan.ps1')
. (Join-Path $PSScriptRoot 'windows-repair-interruption.ps1')
. (Join-Path $PSScriptRoot 'windows-switch-inspection.ps1')
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')

function Invoke-ArsProtectedRepairAction([string]$folder,[string]$mode) {
 if ($mode -cnotin @('execute','recover')) {throw 'Invalid repair action.'}
 $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
 $name=Split-Path -Leaf $folder
 if ((Split-Path -Parent $folder) -ine $state -or $name -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair folder required.'}
 Assert-ArsAdapterPlainPath $folder
 $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
 $entry=Join-Path $PSScriptRoot 'windows-protected-repair-execution-entry.mjs'
 Assert-ArsAdapterPlainPath $node
 Assert-ArsAdapterPlainPath $entry
 $raw=@(& $node $entry '--status')
 if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Repair execution status unavailable.'}
 $policy=$raw[0]|ConvertFrom-Json
 if ($policy.schema -ne 1 -or $policy.kind -cne 'windows-repair-execution-policy' -or $policy.enabled -isnot [bool]) {throw 'Invalid repair execution policy.'}
 if (-not $policy.enabled) {
  [void][Windows.Forms.MessageBox]::Show('Protected repair execution is not enabled in this build. All records are retained. Billing remains stopped.',$title,'OK','Information')
  return
 }
 $question=if ($mode -ceq 'recover') {'Restore the retained previous application and verify it under database protection? Billing will remain locked pending verified restart.'} else {'Apply the verified repair build and check readiness under database protection? Billing will remain locked pending verified restart.'}
 if ([Windows.Forms.MessageBox]::Show($question,$title,'YesNo','Question','Button2') -ne 'Yes') {return}
 $raw=@(& $node $entry $name $mode)
 if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Protected repair execution blocked.'}
 $result=$raw[0]|ConvertFrom-Json
 if ($result.schema -ne 1 -or $result.kind -cne 'windows-protected-repair-execution' -or $result.status -cnotin @('candidate-verified','previous-verified') -or $result.receiptDigest -cnotmatch '^[a-f0-9]{64}$' -or $result.maintenanceRetained -ne $true -or $result.activationAllowed -ne $false -or $result.businessTrafficAllowed -ne $false) {throw 'Invalid protected repair completion.'}
 $label=if ($result.status -ceq 'candidate-verified') {'Repaired application verified.'} else {'Previous application restored and verified.'}
 [void][Windows.Forms.MessageBox]::Show(($label+' Maintenance remains active until verified reopening is available.'),$title,'OK','Information')
}

function Get-ArsUpdateInterruption([string]$Control) {
 if (-not (Test-Path -LiteralPath $Control)) {return}
 $entries=@(Get-ChildItem -LiteralPath $Control -Force -ErrorAction Stop)
 $markers=@($entries | Where-Object {
  $_.Name -in @('runtime-switch-journal.json','runtime-switch-intent.json','runtime-active.json',
    'runtime-previous.json','runtime-failed-candidate.json','handoff-pending.json','release-selection.json',
    'runtime-activation-interrupted.json','runtime-migration-interrupted.json','maintenance.json','maintenance-shutdown.json','activation.json','switch-journal.json') -or $_.Name -like 'runtime-switch-pending-*' -or
    $_.Name -like 'journal-history-*' -or $_.Name -like 'handoff-stage-*' -or $_.Name -like 'handoff-closure*'
 })
 if ($markers.Count) {Get-ArsSwitchInspection $Control}
}
function Get-ArsMaintenanceSummary {
 $control=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control'
 $held=$false
 $interruption=Get-ArsUpdateInterruption $control
 foreach ($name in @('maintenance.json','runtime-activation-interrupted.json','runtime-switch-intent.json','handoff-pending.json','repair-interrupted.json')) {
  if (Test-Path -LiteralPath (Join-Path $control $name)) { $held=$true }
 }
 $build=(Test-Path -LiteralPath (Join-Path $root 'dist/server.cjs') -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $root 'dist/index.html') -PathType Leaf)
 $config=Test-Path -LiteralPath (Join-Path $root '.env.local') -PathType Leaf
 $ready=$false
 if (-not $held -and -not $interruption) {
  try {
   $request=[Net.HttpWebRequest]::Create('http://127.0.0.1:3000/api/ready')
   $request.Proxy=$null
   $request.AllowAutoRedirect=$false
   $request.Timeout=3000
   $response=$request.GetResponse()
   try {
    $reader=New-Object IO.StreamReader($response.GetResponseStream())
    try {
     $buffer=New-Object char[] 65537
     $count=$reader.ReadBlock($buffer,0,$buffer.Length)
     if ($count -lt $buffer.Length) {
      $data=(-join $buffer[0..($count-1)]) | ConvertFrom-Json
      $ready=$data.ok -eq $true -and $data.status -eq 'ready' -and $data.database -eq 'reachable' -and $data.sourceOfTruth -eq 'normalized'
     }
    } finally { $reader.Dispose() }
   } finally { $response.Dispose() }
  } catch {}
 }
 $buildId='Unavailable'
 try {
  $release=Get-Content -LiteralPath (Join-Path $root 'PILOT-RELEASE.json') -Raw -ErrorAction Stop | ConvertFrom-Json
  if ($release.commit -is [string] -and $release.commit -cmatch '^[0-9a-f]{40}$') {$buildId=$release.commit.Substring(0,12)}
 } catch {}
 @(
  ('Package build: '+$buildId+'   |   Production files: '+$(if ($build) {'Present'} else {'Review required'}))
  ('Runtime configuration: '+$(if ($config) {'Present (not validated)'} else {'Review required'}))
  ('Maintenance evidence: '+$(if ($held -or $interruption) {'Review required'} else {'No listed marker found'}))
  ('Database readiness: '+$(if ($ready) {'Endpoint reports ready'} else {'Not confirmed'}))
  ''
  'Diagnostics and isolated repair preparation. Repair activation and uninstall remain locked.'
 ) -join [Environment]::NewLine
}
# Use a single explicit action per selection; no cascading confirmation dialogs.
function Show-ArsMaintenanceMenu([switch]$Stopped) {
 $form=New-ArsSetupForm 'Maintenance Center'
 try {
  $form.ClientSize=New-Object Drawing.Size(640,647)
  $summary=New-Object Windows.Forms.Label
  $summary.SetBounds(26,130,586,135)
  $summary.Text=Get-ArsMaintenanceSummary
  $form.Controls.Add($summary)
  $items=@(
   @{id='update';label='Software updates'},
   @{id='recovery';label='Review interrupted update'},
   @{id='shutdown';label='Prepare maintenance shutdown'},
   @{id='uninstall';label='Uninstall preview'},
   @{id='repair-review';label='Review repair readiness'},
   @{id='repair-new';label='Prepare repair files'},
   @{id='repair-test';label='Test isolated repair'},
   @{id='repair-backup';label='Review repair backup'},
   @{id='database-recovery';label='Database Recovery Center'}
  )
  if ($Stopped) {
   $items=@(
    @{id='backup';label='Create or review update backup'},
    @{id='cancel-preparation';label='Cancel maintenance preparation'},
    @{id='repair-new';label='Prepare repair files'},
    @{id='repair-backup';label='Review repair backup'},
    @{id='repair-test';label='Test isolated repair'},
    @{id='repair-review';label='Review protected repair'}
   )
  }
  for ($i=0;$i -lt $items.Count;$i++) {
   $item=$items[$i]
   $button=New-Object Windows.Forms.Button
   $button.SetBounds((26+($i%2)*298),(270+[int][Math]::Floor($i/2)*57),286,48)
   $button.Text=$item.label
   $button.Tag=$item.id
   $button.FlatStyle='Flat'
   if ($item.id -ceq 'update') {$button.BackColor=[Drawing.Color]::FromArgb(24,51,79);$button.ForeColor=[Drawing.Color]::White}
   $button.Add_Click({param($sender,$eventArgs) $parent=$sender.FindForm();$parent.Tag=[string]$sender.Tag;$parent.DialogResult=[Windows.Forms.DialogResult]::OK})
   $form.Controls.Add($button)
  }
  $close=New-Object Windows.Forms.Button
  $close.Text='Close';$close.SetBounds(482,571,128,48);$close.DialogResult='Cancel'
  $form.Controls.Add($close);$form.CancelButton=$close;$form.ActiveControl=$close
  if ($form.ShowDialog() -eq 'OK') {return [string]$form.Tag}
  return 'close'
 } finally {$form.Dispose()}
}
try {
 $installedControl=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control'
 if (Test-Path -LiteralPath (Join-Path $installedControl 'installed-update-pending.json')) {
  & (Join-Path $PSScriptRoot 'show-windows-installed-recovery-review.ps1')
  return
 }
 while ($true) {
  # Recheck pending native update evidence before every normal action.
  if (Test-Path -LiteralPath (Join-Path $installedControl 'installed-update-pending.json')) {
   & (Join-Path $PSScriptRoot 'show-windows-installed-recovery-review.ps1')
   break
  }
  $control=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control'
  if (@(Get-ChildItem -LiteralPath $control -Force -ErrorAction SilentlyContinue | Where-Object Name -eq 'repair-interrupted.json').Count) {
   try {
    $null=Review-ArsRepairInterruption
    $marker=(Read-ArsInterruptionFile (Join-Path $control 'repair-interrupted.json'))|ConvertFrom-Json
    Assert-ArsRepairInterruption $marker
    $folder=Join-Path (Split-Path -Parent $control) $marker.repairFolder
    Assert-ArsAdapterPlainPath $folder
    $completed=@(Get-ChildItem -LiteralPath $folder -Force -ErrorAction Stop | Where-Object Name -like 'repair-completion-*')
    if ($completed.Count) {
     $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
     $entry=Join-Path $PSScriptRoot 'windows-protected-repair-execution-entry.mjs'
     Assert-ArsAdapterPlainPath $node
     Assert-ArsAdapterPlainPath $entry
     $raw=@(& $node $entry $marker.repairFolder 'review-completion')
     if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Protected completion review blocked.'}
     $review=$raw[0]|ConvertFrom-Json
     if ($review.schema -ne 1 -or $review.kind -cne 'windows-repair-completion-review' -or $review.completionMatched -ne $true -or $review.maintenanceRetained -ne $true -or $review.activationAllowed -ne $false -or $review.startupAllowed -ne $false -or $review.businessTrafficAllowed -ne $false) {throw 'Invalid repair completion review.'}
     if ([Windows.Forms.MessageBox]::Show('The selected application and completed repair records match. Prepare the verified restart archive? Billing remains stopped. No files will be switched.',$title,'YesNo','Question','Button2') -eq 'Yes') {
      $raw=@(& $node $entry $marker.repairFolder 'prepare-restart')
      if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Protected restart preparation blocked.'}
      $prepared=$raw[0]|ConvertFrom-Json
      if ($prepared.schema -ne 1 -or $prepared.kind -cne 'windows-repair-restart-preparation-review' -or $prepared.archiveVerified -ne $true -or $prepared.preparationDigest -cnotmatch '^[a-f0-9]{64}
    } else {
     Invoke-ArsProtectedRepairAction $folder 'recover'
    }
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Interruption evidence could not be verified. Marker retained. No startup or rollback performed.',$title,'OK','Error')
   }
   break
  }
  # A verified ordinary shutdown is not an interrupted release switch.
  # The cancellation tool independently rechecks all evidence under its mutex.
  $ordinary=$false
  try {
   $binding=Get-ArsInstalledLifecycleBinding $root $control
   $null=Assert-ArsPreActivationCancellation $binding
   $ordinary=$true
  } catch {}
  # Recover an interrupted ordinary cancellation only; never clear the hold.
  $proofReview=$null
  try {
   $binding=Get-ArsInstalledLifecycleBinding $root $control
   Assert-ArsAdapterDefaultControl $binding
   $proofReview=Get-ArsCancellationProofRecovery $binding
  } catch {}
  if ($proofReview) {
   if (Show-ArsSetupPage 'Interrupted maintenance cancellation' 'A retained archive matches the stopped application and its maintenance hold. Restore the missing shutdown proof? The existing POS remains stopped. No database restore, release switch or automatic startup is performed.' 'Restore shutdown proof') {
    try {
     $null=Restore-ArsCancellationProof $binding $proofReview 'RESTORE SHUTDOWN PROOF'
     [void][Windows.Forms.MessageBox]::Show('Shutdown proof restored. Maintenance remains active. Reopen Maintenance Center to review or cancel update preparation.',$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('Recovery blocked or incomplete. Maintenance remains active. Contact RS Nextward.',$title,'OK','Warning')
    }
   }
   break
  }
  $interruption=if (-not $ordinary) {Get-ArsUpdateInterruption $control}
  if (Test-Path -LiteralPath (Join-Path $control 'runtime-switch-intent.json')) {
   $archiveRoot=Join-Path (Split-Path -Parent $control) 'update-recovery'
   $archived=Get-ArsArchivedSwitchReview $control $archiveRoot
   $summary='Protected update archive: '+$archived.state
   if ($archived.phase) {$summary+='; phase: '+$archived.phase}
   if ($archived.interruptionBoundary -ceq 'forward-pointer-replaced') {$summary+='; candidate pointer replaced before journal commit. Startup remains blocked.'}
   elseif ($archived.interruptionBoundary -ceq 'rollback-pointer-replaced') {$summary+='; previous pointer restored before rollback journal commit. Startup remains blocked.'}
   if ($archived.canCancelPreparedIntent -or $archived.canResumePreparation) {
    if (Show-ArsSetupPage 'Prepared update review' ($summary+[Environment]::NewLine+'The previous release remains selected. Resume verified preparation or review the retained intent; live installation remains locked.') 'Open activation review') {
     & (Join-Path $PSScriptRoot 'show-windows-activation-review.ps1')
    }
   } else {
    [void][Windows.Forms.MessageBox]::Show(($summary+[Environment]::NewLine+'Keep maintenance active. Archive evidence is incomplete, advanced or unverifiable. Contact RS Nextward; do not cancel or resume billing.'),$title,'OK','Warning')
   }
   break
  }
  if ($interruption) {
   $reason=switch ($interruption.state) {
    'manual-recovery-required' {'The previous release did not pass readiness after rollback.'}
    'pointer-conflict' {'The selected release differs from the recorded switch phase.'}
    'pending-switch-evidence' {'An unfinished update transaction is present. Retain all pending records; support must resolve the interruption.'}
    'incomplete-switch-evidence' {'The update journal or release selection record is missing.'}
    'switch-review-required' {"Recorded phase: $($interruption.phase). Review is required before startup."}
    default {'Update evidence could not be verified.'}
   }
   $reviewable=$interruption.historyVerified -eq $true -and -not [string]::IsNullOrWhiteSpace($interruption.evidenceInventory)
   $trust=Get-ArsRecoveryTrustReview $control $PSScriptRoot
   $trustText=if ($trust.toolsMatched) {'Recovery tool fingerprint: matches retained intent (local integrity only).'} else {'Recovery tool fingerprint: missing, modified, or unverifiable. Recovery execution is not authorized.'}
   $button=if ($reviewable -or $trust.toolsMatched) {'Recheck evidence'} else {'Close'}
   $confirmed=Show-ArsSetupPage 'Interrupted update review' ($reason+[Environment]::NewLine+[Environment]::NewLine+
    'Keep billing stopped. Contact RS Nextward support and retain the backup and update records.'+
    [Environment]::NewLine+[Environment]::NewLine+$trustText+[Environment]::NewLine+'Update records: '+$control) $button
   if ($confirmed -and ($reviewable -or $trust.toolsMatched)) {
    $check=Confirm-ArsRecoveryEvidenceReview $control $PSScriptRoot $interruption $trust
    if ($check.reviewMatched) {
     [void][Windows.Forms.MessageBox]::Show('Reviewed evidence still matches. This is read-only verification; startup and rollback remain locked.',$title,'OK','Information')
    } else {
     [void][Windows.Forms.MessageBox]::Show('Evidence changed, is unavailable, or maintenance is busy. Reopen Maintenance Center for a fresh review. No recovery action performed.',$title,'OK','Warning')
    }
   }
   break
  }
  if ($ordinary) {
   $action=Show-ArsMaintenanceMenu -Stopped
   if ($action -ceq 'close') {break}
   if ($action -ceq 'backup') {
    try {
     # Reuse a verified final archive from this shutdown rather than requiring
     # another backup every time preparation is reopened.
     $recoveryRoot=Join-Path (Split-Path -Parent $control) 'update-recovery'
     $matched=@()
     if (Test-Path -LiteralPath $recoveryRoot -PathType Container) {
      Assert-ArsAdapterPlainPath $recoveryRoot
      foreach ($folder in @(Get-ChildItem -LiteralPath $recoveryRoot -Directory -Force)) {
       if ($folder.Name -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$' -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) {continue}
       try {
        $meta=(Read-ArsSwitchSnapshot (Join-Path $folder.FullName 'recovery.json')).record
        $receipt=Read-ArsSwitchSnapshot (Join-Path $folder.FullName 'protected-final-backup.json')
        if ($meta.previousProject -ieq $root -and $meta.maintenanceDigest -ceq (Assert-ArsPreActivationCancellation $binding) -and $meta.protectedReceiptSha256 -ceq $receipt.digest -and $receipt.record.backupSetVerified -eq $true -and $meta.activationApproved -eq $false) {$matched+= $folder.Name}
       } catch {}
      }
     }
     if ($matched.Count -gt 0 -and (Show-ArsSetupPage 'Continue protected preparation' 'A protected final backup already exists for this shutdown. Continue with the retained archive? All checks will be repeated before preparation.' 'Continue preparation')) {
      & (Join-Path $PSScriptRoot 'show-windows-activation-review.ps1') -PreferredRecoveryId $matched[0]
     } else {
      $completed=@(& (Join-Path $PSScriptRoot 'show-windows-final-backup.ps1'))
      if ($completed.Count -eq 1 -and $completed[0] -cmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$') {
       & (Join-Path $PSScriptRoot 'show-windows-activation-review.ps1') -PreferredRecoveryId $completed[0]
      }
     }
    }
    catch {[void][Windows.Forms.MessageBox]::Show('Final backup window unavailable. Maintenance remains active.',$title,'OK','Warning')}
    break
   }
   if ($action -ceq 'cancel-preparation') {
    if (Show-ArsSetupPage 'Update preparation paused' 'The existing POS is safely stopped. You may cancel preparation and reopen the unchanged installation. All recovery archives will be retained. No release will be switched and no database will be restored.' 'Cancel preparation') {
     & (Join-Path $PSScriptRoot 'cancel-windows-maintenance.ps1') -DesktopLaunch
    }
    break
   }
  }
  if (-not $ordinary) {$action=Show-ArsMaintenanceMenu}
  if ($action -ceq 'close') {break}
  if ($action -ceq 'update') {
   & (Join-Path $PSScriptRoot 'show-windows-installed-update.ps1')
   continue
  }
  if ($action -ceq 'recovery') {
   & (Join-Path $PSScriptRoot 'show-windows-installed-recovery-review.ps1')
   continue
  }
  if ($action -ceq 'database-recovery') {
   & (Join-Path $PSScriptRoot 'show-windows-recovery-center.ps1')
   continue
  }
  if ($action -ceq 'shutdown') {
   if ([Windows.Forms.MessageBox]::Show('Prepare a graceful POS shutdown for maintenance? Finish all billing first. PostgreSQL and business data will be retained.',$title,'YesNo','Question','Button2') -ne 'Yes') {continue}
   try {
    $binding=Get-ArsInstalledLifecycleBinding $root $control
    Stop-ArsInstalledLifecycle $binding
    $null=Assert-ArsInstalledLifecycleStopped $binding
    [void][Windows.Forms.MessageBox]::Show('Managed POS shutdown verified. Maintenance remains active; no update or database restore was applied.',$title,'OK','Information')
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Shutdown was cancelled or could not be verified. Retain all maintenance evidence and contact RS Nextward if needed.',$title,'OK','Warning')
   }
   break
  }
  if ($action -ceq 'uninstall') {
   Show-ArsUninstallPreview $root
   continue
  }
  if ($action -ceq 'repair-review') {
   $picker=New-Object Windows.Forms.FolderBrowserDialog
   try {
    $picker.Description='Select completed managed repair preparation'
    if ($picker.ShowDialog() -ne 'OK') { continue }
    $folder=$picker.SelectedPath
   } finally { $picker.Dispose() }
   try {
    $planFile=Join-Path $folder 'activation-plan.json'
    if ($ordinary -and (Test-Path -LiteralPath $planFile)) {
     $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
     $entry=Join-Path $PSScriptRoot 'windows-protected-repair-review-entry.mjs'
     Assert-ArsAdapterPlainPath $node
     Assert-ArsAdapterPlainPath $entry
     if ((Split-Path -Parent $folder) -ine (Split-Path -Parent $control)) {throw 'Managed repair folder required.'}
     $folderName=Split-Path -Leaf $folder
     $result=@(& $node $entry $folderName)
     if ($LASTEXITCODE -ne 0) {throw 'Protected repair review failed.'}
     $review=($result -join [Environment]::NewLine)|ConvertFrom-Json
     if ($review.schema -ne 1 -or $review.kind -cne 'protected-repair-review' -or $review.repairFolder -cne $folderName -or $review.evidenceMatched -ne $true -or $review.observationOnly -ne $true -or $review.activationAllowed -ne $false) {throw 'Invalid protected repair review result.'}
     if ([Windows.Forms.MessageBox]::Show('The protected repair review passed. Stage the tested application files for this installation?',$title,'YesNo','Question','Button2') -eq 'Yes') {
      . (Join-Path $PSScriptRoot 'windows-stage-repair-build.ps1')
      $digest=Stage-ArsRepairBuild $root $folder
      [void][Windows.Forms.MessageBox]::Show(('Repair build staged and verified. The POS remains stopped.'+[Environment]::NewLine+'Build SHA-256 '+$digest),$title,'OK','Information')
      Invoke-ArsProtectedRepairAction $folder 'execute'
     }
     continue
    }
    $review=Get-ArsRepairReadiness $root $folder
    if (Test-Path -LiteralPath (Join-Path $folder 'rollback-preparation.json')) {
     if ([Windows.Forms.MessageBox]::Show('Prepare or verify the protected repair activation plan? No files will be switched.',$title,'YesNo','Question') -eq 'Yes') {
      $null=Prepare-ArsRepairActivationPlan $root $folder
      [void][Windows.Forms.MessageBox]::Show('Activation plan verified. Live file switching, startup and rollback remain locked.',$title,'OK','Information')
     }
     continue
    }
    if ([Windows.Forms.MessageBox]::Show('Prepare rollback evidence and the protected activation plan for the previous tested application? This does not apply a repair or rollback.',$title,'YesNo','Question') -eq 'Yes') {
     $null=Prepare-ArsRepairRollback $root $folder
     $null=Prepare-ArsRepairActivationPlan $root $folder
     [void][Windows.Forms.MessageBox]::Show('Previous executable, isolated rollback evidence and protected activation plan verified. No live files have been switched. Live activation remains locked.',$title,'OK','Information')
     continue
    }
    [void][Windows.Forms.MessageBox]::Show('Repair evidence, tested container image, native Node version and server syntax matched. Native dependency loading, Windows startup, writer exclusion and rollback are not certified. Activation remains locked.',$title,'OK','Information')
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Repair readiness review blocked. Missing, stale or altered evidence. No repair applied.',$title,'OK','Error')
   }
   continue
  }
  if ($action -cin @('repair-test','repair-backup')) {
   if ($action -ceq 'repair-test') {
    $picker=New-Object Windows.Forms.FolderBrowserDialog
    try {
     $picker.Description='Select managed repair preparation folder'
     if ($picker.ShowDialog() -ne 'OK') { continue }
     $repairFolder=$picker.SelectedPath
    } finally { $picker.Dispose() }
    if (-not (Show-ArsSetupPage 'Isolated repair test' 'Build the exact repair package and restore into a disposable disconnected database? Internet access for dependencies is required. No live repair will be applied.' 'Run test')) { continue }
    try {
     Invoke-ArsRepairRehearsal $root $repairFolder
     [void][Windows.Forms.MessageBox]::Show('Isolated repair rehearsal completed. Activation remains locked.',$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('Repair rehearsal blocked or failed. No live repair applied. Contact RS Nextward support.',$title,'OK','Error')
    }
    continue
   }
   $picker=New-Object Windows.Forms.FolderBrowserDialog
   try {
    $picker.Description='Select managed repair preparation folder'
    if ($picker.ShowDialog() -ne 'OK') { continue }
    $repairFolder=$picker.SelectedPath
    $picker.Description='Select managed update recovery folder'
    if ($picker.ShowDialog() -ne 'OK') { continue }
    $recoveryFolder=$picker.SelectedPath
   } finally { $picker.Dispose() }
   try {
    $expected=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor\update-recovery'
    if ((Split-Path -Parent $recoveryFolder) -ine $expected) { throw 'Managed recovery folder required.' }
    Review-ArsRepairBackup $root $repairFolder (Split-Path -Leaf $recoveryFolder)
    [void][Windows.Forms.MessageBox]::Show('Existing backup evidence matched. Repair candidate restoration testing is still required. Activation remains locked.',$title,'OK','Information')
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Backup review blocked. Existing verified maintenance and restoration evidence is required. No repair applied.',$title,'OK','Error')
   }
   continue
  }
  if ($action -cne 'repair-new') {continue}
  $picker=New-Object Windows.Forms.FolderBrowserDialog
  try {
   $picker.Description='Select extracted exact-version ARS installation package'
   if ($picker.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { continue }
   $source=$picker.SelectedPath
  } finally { $picker.Dispose() }
  if (-not (Show-ArsSetupPage 'Prepare isolated repair' 'Verify and copy the exact installed package? No live files or database will be replaced. A verified backup is required before activation.' 'Prepare')) { continue }
  try {
   $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
   # State may be absent before the first POS launch; do not silently create it.
   $folder=Prepare-ArsRepair $root $source $state
   [void][Windows.Forms.MessageBox]::Show(('Repair source prepared. No repair applied. Backup and activation review required.'+[Environment]::NewLine+$folder),$title,'OK','Information')
  } catch {
   [void][Windows.Forms.MessageBox]::Show('Repair preparation blocked. Existing application and database retained. Contact RS Nextward support.',$title,'OK','Error')
  }
 }
} catch {
 [void][Windows.Forms.MessageBox]::Show('Maintenance diagnostics unavailable. Contact RS Nextward support. No repair or uninstall performed.',$title,'OK','Error')
}
 -or $prepared.selectedDigest -cne $review.selectedDigest -or $prepared.maintenanceRetained -ne $true -or $prepared.activationAllowed -ne $false -or $prepared.startupAllowed -ne $false -or $prepared.businessTrafficAllowed -ne $false) {throw 'Invalid restart preparation.'}
      [void][Windows.Forms.MessageBox]::Show('Restart archive verified and retained. Billing remains stopped until operational restart is enabled.',$title,'OK','Information')
    }
    } else {
     Invoke-ArsProtectedRepairAction $folder 'recover'
    }
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Interruption evidence could not be verified. Marker retained. No startup or rollback performed.',$title,'OK','Error')
   }
   break
  }
  # A verified ordinary shutdown is not an interrupted release switch.
  # The cancellation tool independently rechecks all evidence under its mutex.
  $ordinary=$false
  try {
   $binding=Get-ArsInstalledLifecycleBinding $root $control
   $null=Assert-ArsPreActivationCancellation $binding
   $ordinary=$true
  } catch {}
  # Recover an interrupted ordinary cancellation only; never clear the hold.
  $proofReview=$null
  try {
   $binding=Get-ArsInstalledLifecycleBinding $root $control
   Assert-ArsAdapterDefaultControl $binding
   $proofReview=Get-ArsCancellationProofRecovery $binding
  } catch {}
  if ($proofReview) {
   if (Show-ArsSetupPage 'Interrupted maintenance cancellation' 'A retained archive matches the stopped application and its maintenance hold. Restore the missing shutdown proof? The existing POS remains stopped. No database restore, release switch or automatic startup is performed.' 'Restore shutdown proof') {
    try {
     $null=Restore-ArsCancellationProof $binding $proofReview 'RESTORE SHUTDOWN PROOF'
     [void][Windows.Forms.MessageBox]::Show('Shutdown proof restored. Maintenance remains active. Reopen Maintenance Center to review or cancel update preparation.',$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('Recovery blocked or incomplete. Maintenance remains active. Contact RS Nextward.',$title,'OK','Warning')
    }
   }
   break
  }
  $interruption=if (-not $ordinary) {Get-ArsUpdateInterruption $control}
  if (Test-Path -LiteralPath (Join-Path $control 'runtime-switch-intent.json')) {
   $archiveRoot=Join-Path (Split-Path -Parent $control) 'update-recovery'
   $archived=Get-ArsArchivedSwitchReview $control $archiveRoot
   $summary='Protected update archive: '+$archived.state
   if ($archived.phase) {$summary+='; phase: '+$archived.phase}
   if ($archived.interruptionBoundary -ceq 'forward-pointer-replaced') {$summary+='; candidate pointer replaced before journal commit. Startup remains blocked.'}
   elseif ($archived.interruptionBoundary -ceq 'rollback-pointer-replaced') {$summary+='; previous pointer restored before rollback journal commit. Startup remains blocked.'}
   if ($archived.canCancelPreparedIntent -or $archived.canResumePreparation) {
    if (Show-ArsSetupPage 'Prepared update review' ($summary+[Environment]::NewLine+'The previous release remains selected. Resume verified preparation or review the retained intent; live installation remains locked.') 'Open activation review') {
     & (Join-Path $PSScriptRoot 'show-windows-activation-review.ps1')
    }
   } else {
    [void][Windows.Forms.MessageBox]::Show(($summary+[Environment]::NewLine+'Keep maintenance active. Archive evidence is incomplete, advanced or unverifiable. Contact RS Nextward; do not cancel or resume billing.'),$title,'OK','Warning')
   }
   break
  }
  if ($interruption) {
   $reason=switch ($interruption.state) {
    'manual-recovery-required' {'The previous release did not pass readiness after rollback.'}
    'pointer-conflict' {'The selected release differs from the recorded switch phase.'}
    'pending-switch-evidence' {'An unfinished update transaction is present. Retain all pending records; support must resolve the interruption.'}
    'incomplete-switch-evidence' {'The update journal or release selection record is missing.'}
    'switch-review-required' {"Recorded phase: $($interruption.phase). Review is required before startup."}
    default {'Update evidence could not be verified.'}
   }
   $reviewable=$interruption.historyVerified -eq $true -and -not [string]::IsNullOrWhiteSpace($interruption.evidenceInventory)
   $trust=Get-ArsRecoveryTrustReview $control $PSScriptRoot
   $trustText=if ($trust.toolsMatched) {'Recovery tool fingerprint: matches retained intent (local integrity only).'} else {'Recovery tool fingerprint: missing, modified, or unverifiable. Recovery execution is not authorized.'}
   $button=if ($reviewable -or $trust.toolsMatched) {'Recheck evidence'} else {'Close'}
   $confirmed=Show-ArsSetupPage 'Interrupted update review' ($reason+[Environment]::NewLine+[Environment]::NewLine+
    'Keep billing stopped. Contact RS Nextward support and retain the backup and update records.'+
    [Environment]::NewLine+[Environment]::NewLine+$trustText+[Environment]::NewLine+'Update records: '+$control) $button
   if ($confirmed -and ($reviewable -or $trust.toolsMatched)) {
    $check=Confirm-ArsRecoveryEvidenceReview $control $PSScriptRoot $interruption $trust
    if ($check.reviewMatched) {
     [void][Windows.Forms.MessageBox]::Show('Reviewed evidence still matches. This is read-only verification; startup and rollback remain locked.',$title,'OK','Information')
    } else {
     [void][Windows.Forms.MessageBox]::Show('Evidence changed, is unavailable, or maintenance is busy. Reopen Maintenance Center for a fresh review. No recovery action performed.',$title,'OK','Warning')
    }
   }
   break
  }
  if ($ordinary) {
   $action=Show-ArsMaintenanceMenu -Stopped
   if ($action -ceq 'close') {break}
   if ($action -ceq 'backup') {
    try {
     # Reuse a verified final archive from this shutdown rather than requiring
     # another backup every time preparation is reopened.
     $recoveryRoot=Join-Path (Split-Path -Parent $control) 'update-recovery'
     $matched=@()
     if (Test-Path -LiteralPath $recoveryRoot -PathType Container) {
      Assert-ArsAdapterPlainPath $recoveryRoot
      foreach ($folder in @(Get-ChildItem -LiteralPath $recoveryRoot -Directory -Force)) {
       if ($folder.Name -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$' -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) {continue}
       try {
        $meta=(Read-ArsSwitchSnapshot (Join-Path $folder.FullName 'recovery.json')).record
        $receipt=Read-ArsSwitchSnapshot (Join-Path $folder.FullName 'protected-final-backup.json')
        if ($meta.previousProject -ieq $root -and $meta.maintenanceDigest -ceq (Assert-ArsPreActivationCancellation $binding) -and $meta.protectedReceiptSha256 -ceq $receipt.digest -and $receipt.record.backupSetVerified -eq $true -and $meta.activationApproved -eq $false) {$matched+= $folder.Name}
       } catch {}
      }
     }
     if ($matched.Count -gt 0 -and (Show-ArsSetupPage 'Continue protected preparation' 'A protected final backup already exists for this shutdown. Continue with the retained archive? All checks will be repeated before preparation.' 'Continue preparation')) {
      & (Join-Path $PSScriptRoot 'show-windows-activation-review.ps1') -PreferredRecoveryId $matched[0]
     } else {
      $completed=@(& (Join-Path $PSScriptRoot 'show-windows-final-backup.ps1'))
      if ($completed.Count -eq 1 -and $completed[0] -cmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$') {
       & (Join-Path $PSScriptRoot 'show-windows-activation-review.ps1') -PreferredRecoveryId $completed[0]
      }
     }
    }
    catch {[void][Windows.Forms.MessageBox]::Show('Final backup window unavailable. Maintenance remains active.',$title,'OK','Warning')}
    break
   }
   if ($action -ceq 'cancel-preparation') {
    if (Show-ArsSetupPage 'Update preparation paused' 'The existing POS is safely stopped. You may cancel preparation and reopen the unchanged installation. All recovery archives will be retained. No release will be switched and no database will be restored.' 'Cancel preparation') {
     & (Join-Path $PSScriptRoot 'cancel-windows-maintenance.ps1') -DesktopLaunch
    }
    break
   }
  }
  if (-not $ordinary) {$action=Show-ArsMaintenanceMenu}
  if ($action -ceq 'close') {break}
  if ($action -ceq 'update') {
   & (Join-Path $PSScriptRoot 'show-windows-installed-update.ps1')
   continue
  }
  if ($action -ceq 'recovery') {
   & (Join-Path $PSScriptRoot 'show-windows-installed-recovery-review.ps1')
   continue
  }
  if ($action -ceq 'database-recovery') {
   & (Join-Path $PSScriptRoot 'show-windows-recovery-center.ps1')
   continue
  }
  if ($action -ceq 'shutdown') {
   if ([Windows.Forms.MessageBox]::Show('Prepare a graceful POS shutdown for maintenance? Finish all billing first. PostgreSQL and business data will be retained.',$title,'YesNo','Question','Button2') -ne 'Yes') {continue}
   try {
    $binding=Get-ArsInstalledLifecycleBinding $root $control
    Stop-ArsInstalledLifecycle $binding
    $null=Assert-ArsInstalledLifecycleStopped $binding
    [void][Windows.Forms.MessageBox]::Show('Managed POS shutdown verified. Maintenance remains active; no update or database restore was applied.',$title,'OK','Information')
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Shutdown was cancelled or could not be verified. Retain all maintenance evidence and contact RS Nextward if needed.',$title,'OK','Warning')
   }
   break
  }
  if ($action -ceq 'uninstall') {
   Show-ArsUninstallPreview $root
   continue
  }
  if ($action -ceq 'repair-review') {
   $picker=New-Object Windows.Forms.FolderBrowserDialog
   try {
    $picker.Description='Select completed managed repair preparation'
    if ($picker.ShowDialog() -ne 'OK') { continue }
    $folder=$picker.SelectedPath
   } finally { $picker.Dispose() }
   try {
    $planFile=Join-Path $folder 'activation-plan.json'
    if ($ordinary -and (Test-Path -LiteralPath $planFile)) {
     $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
     $entry=Join-Path $PSScriptRoot 'windows-protected-repair-review-entry.mjs'
     Assert-ArsAdapterPlainPath $node
     Assert-ArsAdapterPlainPath $entry
     if ((Split-Path -Parent $folder) -ine (Split-Path -Parent $control)) {throw 'Managed repair folder required.'}
     $folderName=Split-Path -Leaf $folder
     $result=@(& $node $entry $folderName)
     if ($LASTEXITCODE -ne 0) {throw 'Protected repair review failed.'}
     $review=($result -join [Environment]::NewLine)|ConvertFrom-Json
     if ($review.schema -ne 1 -or $review.kind -cne 'protected-repair-review' -or $review.repairFolder -cne $folderName -or $review.evidenceMatched -ne $true -or $review.observationOnly -ne $true -or $review.activationAllowed -ne $false) {throw 'Invalid protected repair review result.'}
     if ([Windows.Forms.MessageBox]::Show('The protected repair review passed. Stage the tested application files for this installation?',$title,'YesNo','Question','Button2') -eq 'Yes') {
      . (Join-Path $PSScriptRoot 'windows-stage-repair-build.ps1')
      $digest=Stage-ArsRepairBuild $root $folder
      [void][Windows.Forms.MessageBox]::Show(('Repair build staged and verified. The POS remains stopped.'+[Environment]::NewLine+'Build SHA-256 '+$digest),$title,'OK','Information')
      Invoke-ArsProtectedRepairAction $folder 'execute'
     }
     continue
    }
    $review=Get-ArsRepairReadiness $root $folder
    if (Test-Path -LiteralPath (Join-Path $folder 'rollback-preparation.json')) {
     if ([Windows.Forms.MessageBox]::Show('Prepare or verify the protected repair activation plan? No files will be switched.',$title,'YesNo','Question') -eq 'Yes') {
      $null=Prepare-ArsRepairActivationPlan $root $folder
      [void][Windows.Forms.MessageBox]::Show('Activation plan verified. Live file switching, startup and rollback remain locked.',$title,'OK','Information')
     }
     continue
    }
    if ([Windows.Forms.MessageBox]::Show('Prepare rollback evidence and the protected activation plan for the previous tested application? This does not apply a repair or rollback.',$title,'YesNo','Question') -eq 'Yes') {
     $null=Prepare-ArsRepairRollback $root $folder
     $null=Prepare-ArsRepairActivationPlan $root $folder
     [void][Windows.Forms.MessageBox]::Show('Previous executable, isolated rollback evidence and protected activation plan verified. No live files have been switched. Live activation remains locked.',$title,'OK','Information')
     continue
    }
    [void][Windows.Forms.MessageBox]::Show('Repair evidence, tested container image, native Node version and server syntax matched. Native dependency loading, Windows startup, writer exclusion and rollback are not certified. Activation remains locked.',$title,'OK','Information')
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Repair readiness review blocked. Missing, stale or altered evidence. No repair applied.',$title,'OK','Error')
   }
   continue
  }
  if ($action -cin @('repair-test','repair-backup')) {
   if ($action -ceq 'repair-test') {
    $picker=New-Object Windows.Forms.FolderBrowserDialog
    try {
     $picker.Description='Select managed repair preparation folder'
     if ($picker.ShowDialog() -ne 'OK') { continue }
     $repairFolder=$picker.SelectedPath
    } finally { $picker.Dispose() }
    if (-not (Show-ArsSetupPage 'Isolated repair test' 'Build the exact repair package and restore into a disposable disconnected database? Internet access for dependencies is required. No live repair will be applied.' 'Run test')) { continue }
    try {
     Invoke-ArsRepairRehearsal $root $repairFolder
     [void][Windows.Forms.MessageBox]::Show('Isolated repair rehearsal completed. Activation remains locked.',$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('Repair rehearsal blocked or failed. No live repair applied. Contact RS Nextward support.',$title,'OK','Error')
    }
    continue
   }
   $picker=New-Object Windows.Forms.FolderBrowserDialog
   try {
    $picker.Description='Select managed repair preparation folder'
    if ($picker.ShowDialog() -ne 'OK') { continue }
    $repairFolder=$picker.SelectedPath
    $picker.Description='Select managed update recovery folder'
    if ($picker.ShowDialog() -ne 'OK') { continue }
    $recoveryFolder=$picker.SelectedPath
   } finally { $picker.Dispose() }
   try {
    $expected=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor\update-recovery'
    if ((Split-Path -Parent $recoveryFolder) -ine $expected) { throw 'Managed recovery folder required.' }
    Review-ArsRepairBackup $root $repairFolder (Split-Path -Leaf $recoveryFolder)
    [void][Windows.Forms.MessageBox]::Show('Existing backup evidence matched. Repair candidate restoration testing is still required. Activation remains locked.',$title,'OK','Information')
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Backup review blocked. Existing verified maintenance and restoration evidence is required. No repair applied.',$title,'OK','Error')
   }
   continue
  }
  if ($action -cne 'repair-new') {continue}
  $picker=New-Object Windows.Forms.FolderBrowserDialog
  try {
   $picker.Description='Select extracted exact-version ARS installation package'
   if ($picker.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { continue }
   $source=$picker.SelectedPath
  } finally { $picker.Dispose() }
  if (-not (Show-ArsSetupPage 'Prepare isolated repair' 'Verify and copy the exact installed package? No live files or database will be replaced. A verified backup is required before activation.' 'Prepare')) { continue }
  try {
   $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
   # State may be absent before the first POS launch; do not silently create it.
   $folder=Prepare-ArsRepair $root $source $state
   [void][Windows.Forms.MessageBox]::Show(('Repair source prepared. No repair applied. Backup and activation review required.'+[Environment]::NewLine+$folder),$title,'OK','Information')
  } catch {
   [void][Windows.Forms.MessageBox]::Show('Repair preparation blocked. Existing application and database retained. Contact RS Nextward support.',$title,'OK','Error')
  }
 }
} catch {
 [void][Windows.Forms.MessageBox]::Show('Maintenance diagnostics unavailable. Contact RS Nextward support. No repair or uninstall performed.',$title,'OK','Error')
}
