# Windows Maintenance Center for diagnostics and explicitly approved maintenance tools.
# Compatibility contract v1: newer presentation, original registered operations.
param([string]$RegisteredOriginalProject='')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$operationScripts=$PSScriptRoot
$title='RS Nextward | ARS Distributors Maintenance Center'
$maintenanceWindowMutex=$null
$ownsMaintenanceWindow=$false
$maintenanceStage='initialization'
try {
 Add-Type -AssemblyName System.Windows.Forms
 Add-Type -AssemblyName System.Drawing
 [Windows.Forms.Application]::EnableVisualStyles()
 if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne [Threading.ApartmentState]::STA) {throw 'Maintenance Center requires a Windows STA session.'}
 # Separate from the launcher/DB mutex: maintenance actions still acquire
 # their existing protected scopes independently. No startup locks are held
 # while an operator is reading the menu.
 $maintenanceWindowMutex=New-Object Threading.Mutex($false,'Local\ARSDistributorMaintenanceWindow')
 try {$ownsMaintenanceWindow=$maintenanceWindowMutex.WaitOne(0)}
 catch [Threading.AbandonedMutexException] {$ownsMaintenanceWindow=$true}
 if (-not $ownsMaintenanceWindow) {
  [void][Windows.Forms.MessageBox]::Show('Maintenance Center is already open. Select its window from the Windows taskbar.',$title,'OK','Information')
  return
 }
 $maintenanceStage='checking registered maintenance origin'
if ($RegisteredOriginalProject) {
 # The bridge verifies publisher provenance before launching this entry.
 # Independently bind operational dispatch to the registered original.
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 if ([IO.Path]::GetFullPath($RegisteredOriginalProject) -ine $RegisteredOriginalProject) {throw 'Invalid registered maintenance origin.'}
 Assert-ArsPlainPath $RegisteredOriginalProject
 $null=Get-ArsRegisteredPermanentRuntime $RegisteredOriginalProject $state
 $root=$RegisteredOriginalProject
 $operationScripts=Join-Path $root 'scripts'
 Assert-ArsPlainPath $operationScripts
}
 $maintenanceStage='loading tools'
. (Join-Path $PSScriptRoot 'windows-setup-ui.ps1')
. (Join-Path $PSScriptRoot 'windows-maintenance-viewport.ps1')
. (Join-Path $operationScripts 'windows-setup-destination.ps1')
. (Join-Path $operationScripts 'windows-uninstall-preview.ps1')
. (Join-Path $operationScripts 'windows-repair-activation-plan.ps1')
. (Join-Path $operationScripts 'windows-repair-interruption.ps1')
. (Join-Path $operationScripts 'windows-switch-inspection.ps1')
. (Join-Path $operationScripts 'windows-prepared-fingerprint.ps1')
. (Join-Path $operationScripts 'windows-installed-lifecycle.ps1')

# Present managed folders only. A listed folder is not verified evidence;
# the existing operation-specific validators still decide whether to proceed.
function Select-ArsManagedRepairFolder([ValidateSet('review','test','backup','recovery')][string]$Purpose) {
 $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
 $parent=if ($Purpose -ceq 'recovery') {Join-Path $state 'update-recovery'} else {$state}
 $pattern=if ($Purpose -ceq 'recovery') {'^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$'} else {'^repair-preparation-[a-f0-9]{32}$'}
 $required=switch ($Purpose) {
  'review' {@('repair-preparation.json','backup-observation.json','repair-restore-test.json','repair-rehearsal-observation.json')}
  'test' {@('repair-preparation.json','backup-observation.json')}
  'backup' {@('repair-preparation.json')}
  'recovery' {@('recovery.json','rollback-compatibility-rehearsal.json')}
 }
 try {
  Assert-ArsAdapterPlainPath $parent
  $folders=@(Get-ChildItem -LiteralPath $parent -Directory -Force -ErrorAction Stop | Where-Object {$_.Name -cmatch $pattern -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)} | Sort-Object Name)
  $eligible=@(foreach ($item in $folders) {
   $complete=$true
   foreach ($name in $required) {
    $member=Join-Path $item.FullName $name
    if (-not (Test-Path -LiteralPath $member -PathType Leaf)) {$complete=$false;break}
    Assert-ArsAdapterPlainPath $member
   }
   if ($complete) {$item}
  })
 } catch {
  [void][Windows.Forms.MessageBox]::Show('Managed repair folders could not be inspected. Existing files were retained. Contact RS Nextward support.',$title,'OK','Warning')
  return
 }
 if (-not $eligible.Count) {
  [void][Windows.Forms.MessageBox]::Show('No managed preparation is available for this step. Complete the preceding preparation or backup step first. Nothing has been changed.',$title,'OK','Information')
  return
 }
 $dialog=New-ArsSetupForm 'Select saved repair evidence'
 try {
  $dialog.ClientSize=New-Object Drawing.Size(660,490)
  Enable-ArsMaintenanceViewport $dialog
  $help=New-Object Windows.Forms.Label
  $help.SetBounds(26,125,586,58)
  $help.Text='Choose a saved preparation below. The selected evidence will be checked again before any protected action. No folder has been approved merely by appearing here.'
  $dialog.Controls.Add($help)
  $list=New-Object Windows.Forms.ListBox
  $list.SetBounds(26,190,586,210)
  $list.HorizontalScrollbar=$true
  $list.SelectionMode='One'
  foreach ($item in $eligible) {[void]$list.Items.Add(($item.LastWriteTime.ToString('yyyy-MM-dd HH:mm')+'  |  '+$item.Name))}
  $dialog.Controls.Add($list)
  $choose=New-Object Windows.Forms.Button
  $choose.Text='Continue';$choose.SetBounds(352,420,125,42);$choose.Enabled=$false;$choose.DialogResult='OK'
  $cancel=New-Object Windows.Forms.Button
  $cancel.Text='Cancel';$cancel.SetBounds(486,420,125,42);$cancel.DialogResult='Cancel'
  $dialog.Controls.AddRange(@($choose,$cancel))
  $dialog.CancelButton=$cancel;$dialog.AcceptButton=$choose
  $list.Add_SelectedIndexChanged({$choose.Enabled=$list.SelectedIndex -ge 0}.GetNewClosure())
  if ($dialog.ShowDialog() -ne 'OK' -or $list.SelectedIndex -lt 0) {return}
  $selected=$eligible[$list.SelectedIndex].FullName
  if ((Split-Path -Parent $selected) -ine $parent -or (Split-Path -Leaf $selected) -cnotmatch $pattern) {throw 'Managed folder selection changed.'}
  Assert-ArsAdapterPlainPath $selected
  foreach ($name in $required) {Assert-ArsAdapterPlainPath (Join-Path $selected $name)}
  return $selected
 } catch {
  [void][Windows.Forms.MessageBox]::Show('The selected folder could not be verified. No repair was applied.',$title,'OK','Warning')
 } finally {$dialog.Dispose()}
}

function Invoke-ArsProtectedRepairAction([string]$folder,[string]$mode) {
 if ($mode -cnotin @('execute','recover')) {throw 'Invalid repair action.'}
 $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
 $name=Split-Path -Leaf $folder
 if ((Split-Path -Parent $folder) -ine $state -or $name -cnotmatch '^repair-preparation-[a-f0-9]{32}$') {throw 'Managed repair folder required.'}
 Assert-ArsAdapterPlainPath $folder
 $node=(Resolve-ArsPlainNodeExecutable)
 $entry=Join-Path $operationScripts 'windows-protected-repair-execution-entry.mjs'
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
 # Runtime incident markers live outside desktop-control. Presence alone is
 # enough to report protection, never enough to authorize a recovery.
 $runtime=Join-Path (Split-Path -Parent $control) 'runtime'
 $incidentNames=@('.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json')
 $incidentState='not-observed'
 try {
  if (Test-Path -LiteralPath $runtime) {
   Assert-ArsAdapterPlainPath $runtime
   if (@(Get-ChildItem -LiteralPath $runtime -Force -ErrorAction Stop | Where-Object {$_.Name -in $incidentNames}).Count) {$incidentState='review-required';$held=$true}
  } elseif (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $control) 'runtime-registration.json')) {$incidentState='unknown';$held=$true}
 } catch {$incidentState='unknown';$held=$true}
 foreach ($name in @('maintenance.json','maintenance-shutdown.json','installed-update-pending.json','cloud-recovery-pending.json','runtime-activation-interrupted.json','runtime-switch-intent.json','handoff-pending.json','repair-interrupted.json')) {
  if (Test-Path -LiteralPath (Join-Path $control $name)) { $held=$true }
 }
 $build=(Test-Path -LiteralPath (Join-Path $root 'dist/server.cjs') -PathType Leaf) -and (Test-Path -LiteralPath (Join-Path $root 'dist/index.html') -PathType Leaf)
 $configRoot=if (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $control) 'runtime-registration.json')) {$runtime} else {$root}
 $config=Test-Path -LiteralPath (Join-Path $configRoot '.env.local') -PathType Leaf
 $ready=$false
 if (-not $held -and -not $interruption) {
  try {
   $request=[Net.HttpWebRequest]::Create('http://127.0.0.1:3000/api/ready')
   $request.Proxy=$null
   $request.AllowAutoRedirect=$false
   $request.Timeout=3000
   $request.ReadWriteTimeout=3000
   $response=$request.GetResponse()
   try {
    $reader=New-Object IO.StreamReader($response.GetResponseStream())
    try {
     $buffer=New-Object char[] 65537
     $count=$reader.ReadBlock($buffer,0,$buffer.Length)
     if ($count -gt 0 -and $count -lt $buffer.Length) {
      $data=(-join $buffer[0..($count-1)]) | ConvertFrom-Json
      $ready=$data.ok -eq $true -and $data.status -eq 'ready' -and $data.database -eq 'reachable' -and $data.sourceOfTruth -eq 'normalized' -and $data.businessTrafficAllowed -eq $true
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
 $guidance=if ($held -or $interruption) {'Attention required. Keep the existing database. Open Database recovery or review the interrupted update.'}
 elseif (-not $build -or -not $config) {'Application files or configuration need review. Contact support; do not reinstall or reset the database.'}
 elseif ($ready) {'POS is responding and the database reports ready. No repair is recommended by this check.'}
 else {'POS is not currently confirmed ready. If billing cannot open normally, use Database recovery.'}
 @(
  $guidance
  ''
  ('Package build: '+$buildId+'   |   Production files: '+$(if ($build) {'Present'} else {'Review required'}))
  ('Runtime configuration: '+$(if ($config) {'Present (not validated)'} else {'Review required'}))
  ('Maintenance evidence: '+$(if ($incidentState -ceq 'review-required') {'Database recovery required'} elseif ($incidentState -ceq 'unknown') {'Runtime evidence not verified'} elseif ($held -or $interruption) {'Review required'} else {'No listed marker found'}))
  ('Database readiness: '+$(if ($ready) {'Endpoint reports ready'} else {'Not confirmed'}))
  'Status is diagnostic only. Protected operations still require their own checks.'
 ) -join [Environment]::NewLine
}
# Use a single explicit action per selection; no cascading confirmation dialogs.
function Show-ArsMaintenanceMenu([switch]$Stopped) {
 $form=New-ArsSetupForm 'Maintenance Center'
 try {
  $form.ClientSize=New-Object Drawing.Size(660,700)
   Enable-ArsMaintenanceViewport $form
  $summary=New-Object Windows.Forms.Label
  $summary.SetBounds(26,130,586,174)
  $summary.BackColor=[Drawing.Color]::FromArgb(242,246,250)
  $summary.ForeColor=[Drawing.Color]::FromArgb(34,51,72)
  $summary.Padding=New-Object Windows.Forms.Padding(12)
  $summary.Text='Checking installed application and local database status...'
  $form.Controls.Add($summary)
  # Paint the window before probing the local endpoint. Keep all existing
  # per-action checks and the interrupted-update routing unchanged.
  $refreshStatus=New-Object Windows.Forms.Button
  $refreshStatus.Text='Refresh status'
  $refreshStatus.SetBounds(480,74,132,38)
  $refreshStatus.FlatStyle='Flat'
  $form.Controls.Add($refreshStatus)
  $updateStatus={
   $refreshStatus.Enabled=$false
   $summary.Text='Checking installed application and local database status...'
   $summary.Refresh()
   try {$summary.Text=Get-ArsMaintenanceSummary}
   catch {$summary.Text='Application status could not be verified. Use Software updates or Database Recovery Center for a protected review. No changes were made.'}
   finally {$refreshStatus.Enabled=$true}
  }.GetNewClosure()
  $form.Add_Shown($updateStatus)
  $refreshStatus.Add_Click($updateStatus)
  # Normal operators see two everyday actions. Advanced tools remain
  # available, but none is executed merely by revealing the group.
  $items=@(
   @{id='update';label='Software updates';primary=$true},
   @{id='database-recovery';label='Check / recover database';primary=$true},
   @{id='recovery';label='Review interrupted update';primary=$false},
   @{id='cloud-request-review';label='Review cloud recovery request';primary=$false},
   @{id='shutdown';label='Prepare maintenance shutdown';primary=$false},
   @{id='uninstall';label='Uninstall (review only)';primary=$false},
   @{id='repair-review';label='Review repair readiness';primary=$false},
   @{id='repair-new';label='Prepare repair files';primary=$false},
   @{id='repair-test';label='Test isolated repair';primary=$false},
   @{id='repair-backup';label='Review repair backup';primary=$false}
  )
  if ($Stopped) {
   $items=@(
    @{id='backup';label='Create or review update backup';primary=$true},
    @{id='cancel-preparation';label='Cancel maintenance preparation';primary=$true},
    @{id='repair-new';label='Prepare repair files';primary=$false},
    @{id='cloud-request-review';label='Review cloud recovery request';primary=$false},
    @{id='repair-backup';label='Review repair backup';primary=$false},
    @{id='repair-test';label='Test isolated repair';primary=$false},
    @{id='repair-review';label='Review protected repair';primary=$false}
   )
  }
  $caption=New-Object Windows.Forms.Label
  $caption.Text='What would you like to do?';$caption.SetBounds(26,308,586,26)
  $caption.Font=New-Object Drawing.Font('Segoe UI',11,[Drawing.FontStyle]::Bold)
  $form.Controls.Add($caption)
  $advancedPanel=New-Object Windows.Forms.Panel
  $advancedPanel.SetBounds(26,420,586,208)
  $advancedPanel.Visible=$false
  $advancedPanel.AutoScroll=$true
  $form.Controls.Add($advancedPanel)
  $advanced=New-Object Windows.Forms.CheckBox
  $advanced.Text='Show advanced tools (administrator / support)'
  $advanced.SetBounds(26,395,586,26)
  $form.Controls.Add($advanced)
  $advanced.Add_CheckedChanged({$advancedPanel.Visible=$advanced.Checked}.GetNewClosure())
  $primaryIndex=0;$advancedIndex=0
  foreach ($item in $items) {
   $button=New-Object Windows.Forms.Button
   $button.Text=$item.label
   $button.Tag=$item.id
   $button.FlatStyle='Flat'
   $button.FlatAppearance.BorderColor=[Drawing.Color]::FromArgb(190,198,208)
   if ($item.primary) {
    $button.SetBounds((26+$primaryIndex*298),340,286,50)
    $primaryIndex++
    $button.BackColor=[Drawing.Color]::FromArgb(24,51,79);$button.ForeColor=[Drawing.Color]::White
    $form.Controls.Add($button)
   } else {
    $button.SetBounds((($advancedIndex%2)*288),([int][Math]::Floor($advancedIndex/2)*48),278,42)
    $advancedIndex++
    $advancedPanel.Controls.Add($button)
   }
   $button.Add_Click({param($sender,$eventArgs) $parent=$sender.FindForm();$parent.Tag=[string]$sender.Tag;$parent.DialogResult=[Windows.Forms.DialogResult]::OK})
  }
  $close=New-Object Windows.Forms.Button
  $close.Text='Close';$close.SetBounds(482,642,128,42);$close.DialogResult='Cancel'
  $form.Controls.Add($close);$form.CancelButton=$close;$form.ActiveControl=$close
  if ($form.ShowDialog() -eq 'OK') {return [string]$form.Tag}
  return 'close'
 } finally {$form.Dispose()}
}
$maintenanceStage='checking installation'
 $installedControl=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control'
 if (Test-Path -LiteralPath (Join-Path $installedControl 'installed-update-pending.json')) {
  & (Join-Path $operationScripts 'show-windows-installed-recovery-review.ps1')
  return
 }
 while ($true) {
  # A toolkit transaction is support-only until native acceptance passes.
  $bootstrapTransaction=Join-Path (Split-Path -Parent $installedControl) 'recovery-bootstrap-transaction'
  if (Test-Path -LiteralPath $bootstrapTransaction) {
   [void][Windows.Forms.MessageBox]::Show('Recovery toolkit migration evidence exists. Keep maintenance active and contact RS Nextward for verification. No automatic restart, cancellation or replacement is authorized.',$title,'OK','Warning')
   break
  }
  # Recheck pending native update evidence before every normal action.
  if (Test-Path -LiteralPath (Join-Path $installedControl 'installed-update-pending.json')) {
   & (Join-Path $operationScripts 'show-windows-installed-recovery-review.ps1')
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
     $node=(Resolve-ArsPlainNodeExecutable)
     $entry=Join-Path $operationScripts 'windows-protected-repair-execution-entry.mjs'
     Assert-ArsAdapterPlainPath $node
     Assert-ArsAdapterPlainPath $entry
     $closurePath=Join-Path $control 'repair-operational-authorization.json'
     if (Test-Path -LiteralPath $closurePath) {
      $authorization=(Read-ArsInterruptionFile $closurePath)|ConvertFrom-Json
      if ($authorization.schema -ne 1 -or $authorization.kind -cne 'windows-repair-operational-authorization' -or $authorization.repairFolder -cne $marker.repairFolder -or $authorization.project -ine $root -or $authorization.preparationDigest -cnotmatch '^[a-f0-9]{64}$' -or $authorization.activationAllowed -ne $false -or $authorization.operationalReady -ne $false) {throw 'Invalid interrupted restart authorization.'}
      $status=@(& $node $entry '--status')
      if ($LASTEXITCODE -ne 0 -or $status.Count -ne 1) {throw 'Repair policy unavailable.'}
      $policy=$status[0]|ConvertFrom-Json
      if ($policy.schema -ne 1 -or $policy.kind -cne 'windows-repair-execution-policy' -or $policy.enabled -isnot [bool]) {throw 'Invalid repair policy.'}
      if ($policy.enabled -and [Windows.Forms.MessageBox]::Show('Resume the previously authorized repair restart? Retained evidence will be checked again.',$title,'YesNo','Question','Button2') -eq 'Yes') {
       $raw=@(& $node $entry $marker.repairFolder 'finalize-restart' $authorization.preparationDigest)
       if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Interrupted repair restart blocked.'}
       $closed=$raw[0]|ConvertFrom-Json
       if ($closed.status -cne 'restart-authorized' -or $closed.digest -cne $authorization.selectedDigest -or $closed.operationalReady -ne $false) {throw 'Invalid resumed restart authorization.'}
       & (Join-Path $operationScripts 'start-local.ps1') -DesktopLaunch
      }
      break
     }
     $raw=@(& $node $entry $marker.repairFolder 'review-completion')
     if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Protected completion review blocked.'}
     $review=$raw[0]|ConvertFrom-Json
     if ($review.schema -ne 1 -or $review.kind -cne 'windows-repair-completion-review' -or $review.completionMatched -ne $true -or $review.maintenanceRetained -ne $true -or $review.activationAllowed -ne $false -or $review.startupAllowed -ne $false -or $review.businessTrafficAllowed -ne $false) {throw 'Invalid repair completion review.'}
     if ([Windows.Forms.MessageBox]::Show('The completed repair matches the selected application. Prepare the verified restart archive, then reopen billing if the protected restart checks pass? If reopening is disabled, the verified archive will be retained.',$title,'YesNo','Question','Button2') -eq 'Yes') {
      $raw=@(& $node $entry $marker.repairFolder 'prepare-restart')
      if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Protected restart preparation blocked.'}
      $prepared=$raw[0]|ConvertFrom-Json
      if ($prepared.schema -ne 1 -or $prepared.kind -cne 'windows-repair-restart-preparation-review' -or $prepared.archiveVerified -ne $true -or $prepared.preparationDigest -cnotmatch '^[a-f0-9]{64}$' -or $prepared.selectedDigest -cne $review.selectedDigest -or $prepared.maintenanceRetained -ne $true -or $prepared.activationAllowed -ne $false -or $prepared.startupAllowed -ne $false -or $prepared.businessTrafficAllowed -ne $false) {throw 'Invalid restart preparation.'}
      $status=@(& $node $entry '--status')
      if ($LASTEXITCODE -ne 0 -or $status.Count -ne 1) {throw 'Repair policy unavailable.'}
      $policy=$status[0]|ConvertFrom-Json
      if ($policy.schema -ne 1 -or $policy.kind -cne 'windows-repair-execution-policy' -or $policy.enabled -isnot [bool]) {throw 'Invalid repair policy.'}
      if (-not $policy.enabled) {
       [void][Windows.Forms.MessageBox]::Show('Restart archive verified and retained. Billing remains stopped until operational restart is enabled.',$title,'OK','Information')
      } else {
       # The initial approval covers preparation and verified reopening.
       # Policy, archive, selected digest and protected closure remain mandatory.
       $raw=@(& $node $entry $marker.repairFolder 'finalize-restart' $prepared.preparationDigest)
       if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Protected restart closure blocked.'}
       $closed=$raw[0]|ConvertFrom-Json
       if ($closed.status -cne 'restart-authorized' -or $closed.digest -cne $prepared.selectedDigest -or $closed.operationalReady -ne $false) {throw 'Invalid restart authorization.'}
       & (Join-Path $operationScripts 'start-local.ps1') -DesktopLaunch
      }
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
  $proofReview=$null
  # A normal menu launch does not need to attempt two full shutdown reviews
  # when their mandatory hold is conclusively absent. This is only UI routing:
  # every action still runs its existing checks and acquires its own mutex.
  # If directory inspection fails, retain the previous full-review path.
  $mayHaveHold=$true
  try {
   Assert-ArsAdapterPlainPath $control
   $controlEntries=@(Get-ChildItem -LiteralPath $control -Force -ErrorAction Stop)
   $mayHaveHold=@($controlEntries | Where-Object {$_.Name -ieq 'maintenance.json'}).Count -gt 0
  } catch {}
  if ($mayHaveHold) {
   try {
    $binding=Get-ArsInstalledLifecycleBinding $root $control
    $null=Assert-ArsPreActivationCancellation $binding
    $ordinary=$true
   } catch {}
   # Recover an interrupted ordinary cancellation only; never clear the hold.
   if (-not $ordinary) {
    try {
     $binding=Get-ArsInstalledLifecycleBinding $root $control
     Assert-ArsAdapterDefaultControl $binding
     $proofReview=Get-ArsCancellationProofRecovery $binding
    } catch {}
   }
  }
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
     & (Join-Path $operationScripts 'show-windows-activation-review.ps1')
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
   $trust=Get-ArsRecoveryTrustReview $control $operationScripts
   $trustText=if ($trust.toolsMatched) {'Recovery tool fingerprint: matches retained intent (local integrity only).'} else {'Recovery tool fingerprint: missing, modified, or unverifiable. Recovery execution is not authorized.'}
   $button=if ($reviewable -or $trust.toolsMatched) {'Recheck evidence'} else {'Close'}
   $confirmed=Show-ArsSetupPage 'Interrupted update review' ($reason+[Environment]::NewLine+[Environment]::NewLine+
    'Keep billing stopped. Contact RS Nextward support and retain the backup and update records.'+
    [Environment]::NewLine+[Environment]::NewLine+$trustText+[Environment]::NewLine+'Update records: '+$control) $button
   if ($confirmed -and ($reviewable -or $trust.toolsMatched)) {
    $check=Confirm-ArsRecoveryEvidenceReview $control $operationScripts $interruption $trust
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
     if ($matched.Count -gt 0) {
      # Declining a retained archive must not start a different backup wizard.
      # Return to the maintenance menu with the existing hold intact.
      if (-not (Show-ArsSetupPage 'Continue protected preparation' 'A protected final backup already exists for this shutdown. Continue with the retained archive? All checks will be repeated before preparation.' 'Continue preparation')) {continue}
      & (Join-Path $operationScripts 'show-windows-activation-review.ps1') -PreferredRecoveryId $matched[0]
     } else {
      $completed=@(& (Join-Path $operationScripts 'show-windows-final-backup.ps1'))
      if ($completed.Count -eq 1 -and $completed[0] -cmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$') {
       & (Join-Path $operationScripts 'show-windows-activation-review.ps1') -PreferredRecoveryId $completed[0]
      }
     }
    }
    catch {[void][Windows.Forms.MessageBox]::Show('Final backup window unavailable. Maintenance remains active.',$title,'OK','Warning')}
    break
   }
   if ($action -ceq 'cancel-preparation') {
    if (Show-ArsSetupPage 'Update preparation paused' 'The existing POS is safely stopped. You may cancel preparation and reopen the unchanged installation. All recovery archives will be retained. No release will be switched and no database will be restored.' 'Cancel preparation') {
     & (Join-Path $operationScripts 'cancel-windows-maintenance.ps1') -DesktopLaunch
    }
    break
   }
  }
  $maintenanceStage='opening maintenance menu'
  if (-not $ordinary) {$action=Show-ArsMaintenanceMenu}
  if ($action -ceq 'close') {break}
  if ($action -ceq 'update') {
   if ($RegisteredOriginalProject) {
    # New dialog, original authenticated update status, preparation and coordinator.
    & (Join-Path $PSScriptRoot 'show-windows-installed-update.ps1') -RegisteredOriginalProject $root
   } else {
    & (Join-Path $operationScripts 'show-windows-installed-update.ps1')
   }
   continue
  }
  if ($action -ceq 'recovery') {
   & (Join-Path $operationScripts 'show-windows-installed-recovery-review.ps1')
   continue
  }
  if ($action -ceq 'cloud-request-review') {
   try {
    $requestRoot=Join-Path (Split-Path -Parent $control) 'runtime\backups\cloud-recovery-handoffs'
    Assert-ArsAdapterPlainPath $requestRoot
    $picker=New-Object Windows.Forms.OpenFileDialog
    try {
     $picker.Title='Select saved cloud recovery request'
     $picker.InitialDirectory=$requestRoot
     $picker.Filter='Recovery request (*.json)|*.json'
     $picker.CheckFileExists=$true;$picker.Multiselect=$false
     if ($picker.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) {continue}
     $chosen=[IO.Path]::GetFullPath($picker.FileName)
    } finally {$picker.Dispose()}
    if ((Split-Path -Parent $chosen) -ine $requestRoot -or (Split-Path -Leaf $chosen) -cnotmatch '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.json
   & (Join-Path $operationScripts 'show-windows-recovery-center.ps1')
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
   $folder=Select-ArsManagedRepairFolder 'review'
   if (-not $folder) {continue}
   try {
    $planFile=Join-Path $folder 'activation-plan.json'
    if ($ordinary -and (Test-Path -LiteralPath $planFile)) {
     $node=(Resolve-ArsPlainNodeExecutable)
     $entry=Join-Path $operationScripts 'windows-protected-repair-review-entry.mjs'
     Assert-ArsAdapterPlainPath $node
     Assert-ArsAdapterPlainPath $entry
     if ((Split-Path -Parent $folder) -ine (Split-Path -Parent $control)) {throw 'Managed repair folder required.'}
     $folderName=Split-Path -Leaf $folder
     $result=@(& $node $entry $folderName)
     if ($LASTEXITCODE -ne 0) {throw 'Protected repair review failed.'}
     $review=($result -join [Environment]::NewLine)|ConvertFrom-Json
     if ($review.schema -ne 1 -or $review.kind -cne 'protected-repair-review' -or $review.repairFolder -cne $folderName -or $review.evidenceMatched -ne $true -or $review.observationOnly -ne $true -or $review.activationAllowed -ne $false) {throw 'Invalid protected repair review result.'}
     if ([Windows.Forms.MessageBox]::Show('The protected repair review passed. Stage the tested application files for this installation?',$title,'YesNo','Question','Button2') -eq 'Yes') {
      . (Join-Path $operationScripts 'windows-stage-repair-build.ps1')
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
    $repairFolder=Select-ArsManagedRepairFolder 'test'
    if (-not $repairFolder) {continue}
    if (-not (Show-ArsSetupPage 'Isolated repair test' 'Build the exact repair package and restore into a disposable disconnected database? Internet access for dependencies is required. No live repair will be applied.' 'Run test')) { continue }
    try {
     Invoke-ArsRepairRehearsal $root $repairFolder
     [void][Windows.Forms.MessageBox]::Show('Isolated repair rehearsal completed. Activation remains locked.',$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('Repair rehearsal blocked or failed. No live repair applied. Contact RS Nextward support.',$title,'OK','Error')
    }
    continue
   }
   $repairFolder=Select-ArsManagedRepairFolder 'backup'
   if (-not $repairFolder) {continue}
   $recoveryFolder=Select-ArsManagedRepairFolder 'recovery'
   if (-not $recoveryFolder) {continue}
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
 if (Get-Command Write-ArsDesktopFailure -ErrorAction SilentlyContinue) {Write-ArsDesktopFailure 'maintenance' 'startup'}
 try {
  [void][Windows.Forms.MessageBox]::Show(('Maintenance Center could not complete '+$maintenanceStage+'. Close this window and try opening Maintenance Center again. If the problem persists, contact RS Nextward. Do not reinstall or reset the database.'),$title,'OK','Error')
 } catch {throw 'Maintenance Center startup failed before the graphical error could be displayed.'}
} finally {
 if ($ownsMaintenanceWindow -and $maintenanceWindowMutex) {$maintenanceWindowMutex.ReleaseMutex()}
 if ($maintenanceWindowMutex) {$maintenanceWindowMutex.Dispose()}
}
) {throw 'Choose a managed recovery request.'}
    Assert-ArsAdapterPlainPath $chosen
    $requestId=[IO.Path]::GetFileNameWithoutExtension($chosen)
    $node=Resolve-ArsPlainNodeExecutable
    $entry=Join-Path $operationScripts 'windows-cloud-request-review.mjs'
    Assert-ArsAdapterPlainPath $entry
    $raw=@(& $node $entry $requestId)
    if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Recovery request review failed.'}
    $reviewed=$raw[0]|ConvertFrom-Json
    if ($reviewed.schema -ne 1 -or $reviewed.kind -cne 'windows-cloud-request-review' -or $reviewed.requestId -cne $requestId -or $reviewed.requestDigest -cnotmatch '^[a-f0-9]{64}
   & (Join-Path $operationScripts 'show-windows-recovery-center.ps1')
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
   $folder=Select-ArsManagedRepairFolder 'review'
   if (-not $folder) {continue}
   try {
    $planFile=Join-Path $folder 'activation-plan.json'
    if ($ordinary -and (Test-Path -LiteralPath $planFile)) {
     $node=(Resolve-ArsPlainNodeExecutable)
     $entry=Join-Path $operationScripts 'windows-protected-repair-review-entry.mjs'
     Assert-ArsAdapterPlainPath $node
     Assert-ArsAdapterPlainPath $entry
     if ((Split-Path -Parent $folder) -ine (Split-Path -Parent $control)) {throw 'Managed repair folder required.'}
     $folderName=Split-Path -Leaf $folder
     $result=@(& $node $entry $folderName)
     if ($LASTEXITCODE -ne 0) {throw 'Protected repair review failed.'}
     $review=($result -join [Environment]::NewLine)|ConvertFrom-Json
     if ($review.schema -ne 1 -or $review.kind -cne 'protected-repair-review' -or $review.repairFolder -cne $folderName -or $review.evidenceMatched -ne $true -or $review.observationOnly -ne $true -or $review.activationAllowed -ne $false) {throw 'Invalid protected repair review result.'}
     if ([Windows.Forms.MessageBox]::Show('The protected repair review passed. Stage the tested application files for this installation?',$title,'YesNo','Question','Button2') -eq 'Yes') {
      . (Join-Path $operationScripts 'windows-stage-repair-build.ps1')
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
    $repairFolder=Select-ArsManagedRepairFolder 'test'
    if (-not $repairFolder) {continue}
    if (-not (Show-ArsSetupPage 'Isolated repair test' 'Build the exact repair package and restore into a disposable disconnected database? Internet access for dependencies is required. No live repair will be applied.' 'Run test')) { continue }
    try {
     Invoke-ArsRepairRehearsal $root $repairFolder
     [void][Windows.Forms.MessageBox]::Show('Isolated repair rehearsal completed. Activation remains locked.',$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('Repair rehearsal blocked or failed. No live repair applied. Contact RS Nextward support.',$title,'OK','Error')
    }
    continue
   }
   $repairFolder=Select-ArsManagedRepairFolder 'backup'
   if (-not $repairFolder) {continue}
   $recoveryFolder=Select-ArsManagedRepairFolder 'recovery'
   if (-not $recoveryFolder) {continue}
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
 if (Get-Command Write-ArsDesktopFailure -ErrorAction SilentlyContinue) {Write-ArsDesktopFailure 'maintenance' 'startup'}
 try {
  [void][Windows.Forms.MessageBox]::Show(('Maintenance Center could not complete '+$maintenanceStage+'. Close this window and try opening Maintenance Center again. If the problem persists, contact RS Nextward. Do not reinstall or reset the database.'),$title,'OK','Error')
 } catch {throw 'Maintenance Center startup failed before the graphical error could be displayed.'}
} finally {
 if ($ownsMaintenanceWindow -and $maintenanceWindowMutex) {$maintenanceWindowMutex.ReleaseMutex()}
 if ($maintenanceWindowMutex) {$maintenanceWindowMutex.Dispose()}
}
 -or $reviewed.shutdownAuthorized -isnot [bool] -or $reviewed.shutdownAuthorized -or $reviewed.startupAllowed -isnot [bool] -or $reviewed.startupAllowed -or $reviewed.operationalRecoveryAuthorized -isnot [bool] -or $reviewed.operationalRecoveryAuthorized) {throw 'Unexpected recovery review result.'}
    [void][Windows.Forms.MessageBox]::Show('Recovery request verified. The existing database remains unchanged. This review does not authorize shutdown, restoration or restart.',$title,'OK','Information')
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Recovery request could not be verified. It may have expired, already been used, or no longer match this installation. No shutdown or restoration was requested.',$title,'OK','Warning')
   }
   continue
  }
  if ($action -ceq 'database-recovery') {
   & (Join-Path $operationScripts 'show-windows-recovery-center.ps1')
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
   $folder=Select-ArsManagedRepairFolder 'review'
   if (-not $folder) {continue}
   try {
    $planFile=Join-Path $folder 'activation-plan.json'
    if ($ordinary -and (Test-Path -LiteralPath $planFile)) {
     $node=(Resolve-ArsPlainNodeExecutable)
     $entry=Join-Path $operationScripts 'windows-protected-repair-review-entry.mjs'
     Assert-ArsAdapterPlainPath $node
     Assert-ArsAdapterPlainPath $entry
     if ((Split-Path -Parent $folder) -ine (Split-Path -Parent $control)) {throw 'Managed repair folder required.'}
     $folderName=Split-Path -Leaf $folder
     $result=@(& $node $entry $folderName)
     if ($LASTEXITCODE -ne 0) {throw 'Protected repair review failed.'}
     $review=($result -join [Environment]::NewLine)|ConvertFrom-Json
     if ($review.schema -ne 1 -or $review.kind -cne 'protected-repair-review' -or $review.repairFolder -cne $folderName -or $review.evidenceMatched -ne $true -or $review.observationOnly -ne $true -or $review.activationAllowed -ne $false) {throw 'Invalid protected repair review result.'}
     if ([Windows.Forms.MessageBox]::Show('The protected repair review passed. Stage the tested application files for this installation?',$title,'YesNo','Question','Button2') -eq 'Yes') {
      . (Join-Path $operationScripts 'windows-stage-repair-build.ps1')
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
    $repairFolder=Select-ArsManagedRepairFolder 'test'
    if (-not $repairFolder) {continue}
    if (-not (Show-ArsSetupPage 'Isolated repair test' 'Build the exact repair package and restore into a disposable disconnected database? Internet access for dependencies is required. No live repair will be applied.' 'Run test')) { continue }
    try {
     Invoke-ArsRepairRehearsal $root $repairFolder
     [void][Windows.Forms.MessageBox]::Show('Isolated repair rehearsal completed. Activation remains locked.',$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('Repair rehearsal blocked or failed. No live repair applied. Contact RS Nextward support.',$title,'OK','Error')
    }
    continue
   }
   $repairFolder=Select-ArsManagedRepairFolder 'backup'
   if (-not $repairFolder) {continue}
   $recoveryFolder=Select-ArsManagedRepairFolder 'recovery'
   if (-not $recoveryFolder) {continue}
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
 if (Get-Command Write-ArsDesktopFailure -ErrorAction SilentlyContinue) {Write-ArsDesktopFailure 'maintenance' 'startup'}
 try {
  [void][Windows.Forms.MessageBox]::Show(('Maintenance Center could not complete '+$maintenanceStage+'. Close this window and try opening Maintenance Center again. If the problem persists, contact RS Nextward. Do not reinstall or reset the database.'),$title,'OK','Error')
 } catch {throw 'Maintenance Center startup failed before the graphical error could be displayed.'}
} finally {
 if ($ownsMaintenanceWindow -and $maintenanceWindowMutex) {$maintenanceWindowMutex.ReleaseMutex()}
 if ($maintenanceWindowMutex) {$maintenanceWindowMutex.Dispose()}
}
