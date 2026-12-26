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

# Resolve the same selected release used by the protected staging wrapper.
# Do not select a release from an untrusted running-process record.
function Get-ArsCloudShutdownBinding([string]$Original,[string]$Control) {
 $project=$Original
 $state=Split-Path -Parent $Control
 $pointer=Join-Path $Control 'installed-selected-release.json'
 $receipt=Join-Path $Control 'installed-operational-release.json'
 if ((Test-Path -LiteralPath $pointer) -ne (Test-Path -LiteralPath $receipt)) {throw 'Incomplete selected release authorization.'}
 if (Test-Path -LiteralPath $pointer) {
  foreach ($p in @($pointer,$receipt)) {
   Assert-ArsAdapterPlainPath $p
   $item=Get-Item -LiteralPath $p -Force
   if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid selected release evidence.'}
  }
  $selected=Get-Content -LiteralPath $pointer -Raw|ConvertFrom-Json
  $authorized=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
  if ($selected.kind -cne 'installed-release-pointer' -or $selected.activationAllowed -isnot [bool] -or $selected.activationAllowed -or $authorized.kind -cne 'installed-cold-restart-authorization' -or $authorized.activationAllowed -isnot [bool] -or $authorized.activationAllowed -or $selected.project -ine $authorized.release.project -or $selected.version -cne $authorized.release.version -or $selected.digest -cnotmatch '^[a-f0-9]{64}$' -or $selected.digest -cne $authorized.release.digest -or $selected.serverDigest -cnotmatch '^[a-f0-9]{64}$' -or $selected.serverDigest -cne $authorized.release.serverDigest) {throw 'Selected recovery release differs.'}
  if ($selected.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$' -or ($selected.project -ine $Original -and $selected.project -ine (Join-Path (Join-Path $state 'prepared-releases') $selected.version))) {throw 'Invalid selected recovery project.'}
  $project=$selected.project
  $server=Join-Path $project 'dist/server.cjs'
  Assert-ArsAdapterPlainPath $server
  if ((Get-FileHash -LiteralPath $server -Algorithm SHA256).Hash -ine $selected.serverDigest) {throw 'Selected server changed.'}
 }
 $bound=Get-ArsInstalledLifecycleBinding $project $Control
 Assert-ArsAdapterDefaultControl $bound
 if ((Test-Path -LiteralPath $pointer) -and $bound.version -cne $selected.version) {throw 'Selected release version changed.'}
 return $bound
}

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
      $ready=$data.ok -eq $true -and $data.status -eq 'ready' -and $data.database -eq 'reachable' -and $data.sourceOfTruth -eq 'normalized' -and $data.businessTrafficAllowed -is [bool] -and $data.businessTrafficAllowed -and $data.operationalReady -is [bool] -and $data.operationalReady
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
 $guidance=if ($incidentState -ceq 'review-required' -and -not $interruption) {'The previous session needs a check. Open billing details to see the result.'}
 elseif ($held -or $interruption) {'Attention required. Keep the existing database. Open Database recovery or review the interrupted update.'}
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
  $form.ClientSize=New-Object Drawing.Size(660,470)
  Enable-ArsMaintenanceViewport $form
  $form.BackColor=[Drawing.Color]::FromArgb(248,250,252)
  # Compact branded header; the refresh control has its own reserved column.
  foreach ($control in @($form.Controls)) {
   if ($control -is [Windows.Forms.PictureBox]) {$control.SetBounds(26,12,206,50);$control.BackColor=[Drawing.Color]::White}
   elseif ($control -is [Windows.Forms.Label]) {$control.SetBounds(26,69,426,37);$control.ForeColor=[Drawing.Color]::FromArgb(24,51,79)}
  }
  $refreshStatus=New-Object Windows.Forms.Button
  $refreshStatus.Text='Refresh status'
  $refreshStatus.SetBounds(480,69,132,34)
  $refreshStatus.FlatStyle='Flat'
  $refreshStatus.BackColor=[Drawing.Color]::White
  $form.Controls.Add($refreshStatus)
  $statusCard=New-Object Windows.Forms.Panel
  $statusCard.SetBounds(26,114,586,88)
  $statusCard.BackColor=[Drawing.Color]::FromArgb(235,241,248)
  $form.Controls.Add($statusCard)
  $statusTitle=New-Object Windows.Forms.Label
  $statusTitle.SetBounds(12,8,558,25)
  $statusTitle.Font=New-Object Drawing.Font('Segoe UI',12,[Drawing.FontStyle]::Bold)
  $statusTitle.Text='Checking system status'
  $statusCard.Controls.Add($statusTitle)
  $guidance=New-Object Windows.Forms.Label
  $guidance.SetBounds(12,35,558,49)
  $guidance.ForeColor=[Drawing.Color]::FromArgb(34,51,72)
  $guidance.Text='Checking installed application and local database status...'
  $statusCard.Controls.Add($guidance)
  # Technical evidence remains accessible without crowding the home screen.
  $tabs=New-Object Windows.Forms.TabControl
  $tabs.SetBounds(26,216,586,186)
  $form.Controls.Add($tabs)
  $quickActionsTab=New-Object Windows.Forms.TabPage
  $quickActionsTab.Text='Quick actions';$quickActionsTab.BackColor=[Drawing.Color]::White;$quickActionsTab.AutoScroll=$true
  $advancedPanel=New-Object Windows.Forms.TabPage
  $advancedPanel.Text='Advanced tools';$advancedPanel.BackColor=[Drawing.Color]::White;$advancedPanel.AutoScroll=$true
  $details=New-Object Windows.Forms.TabPage
  $details.Text='Diagnostics';$details.BackColor=[Drawing.Color]::White
  $tabs.TabPages.AddRange([Windows.Forms.TabPage[]]@($quickActionsTab,$advancedPanel,$details))
  $summary=New-Object Windows.Forms.TextBox
  $summary.Multiline=$true;$summary.ReadOnly=$true;$summary.ScrollBars='Vertical';$summary.WordWrap=$true
  $summary.Dock='Fill';$summary.BackColor=[Drawing.Color]::White
  $summary.ForeColor=[Drawing.Color]::FromArgb(34,51,72)
  $summary.Text='Checking installed application and local database status...'
  $details.Controls.Add($summary)
  # Paint before probing. Status presentation grants no operational authority.
  $updateStatus={
   $refreshStatus.Enabled=$false
   $statusTitle.Text='Checking system status'
   $statusCard.BackColor=[Drawing.Color]::FromArgb(235,241,248)
   $statusTitle.ForeColor=[Drawing.Color]::FromArgb(24,51,79)
   $guidance.Text='Checking installed application and local database status...'
   $statusCard.Refresh()
   try {$summary.Text=Get-ArsMaintenanceSummary}
   catch {$summary.Text='Application status could not be verified. Use Software updates or Database Recovery Center for a protected review. No changes were made.'}
   finally {$refreshStatus.Enabled=$true}
   $first=($summary.Text -split '\r?\n',2)[0]
   $guidance.Text=$first
   if ($first -ceq 'POS is responding and the database reports ready. No repair is recommended by this check.') {
    $statusTitle.Text='System reports ready'
    $statusTitle.ForeColor=[Drawing.Color]::FromArgb(22,101,68)
    $statusCard.BackColor=[Drawing.Color]::FromArgb(232,247,238)
   } else {
    $statusTitle.Text='Status needs review'
    $statusTitle.ForeColor=[Drawing.Color]::FromArgb(139,87,17)
    $statusCard.BackColor=[Drawing.Color]::FromArgb(255,248,230)
   }
   $summary.SelectionStart=0;$summary.SelectionLength=0;$summary.ScrollToCaret()
  }.GetNewClosure()
  $form.Add_Shown($updateStatus)
  $refreshStatus.Add_Click($updateStatus)
  $items=@(
   @{id='update';label='Software updates';primary=$true},
   @{id='database-recovery';label='Billing details';primary=$true},
   @{id='recovery';label='Review interrupted update';primary=$false},
   @{id='cloud-request-review';label='Find cloud recovery request';primary=$false},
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
    @{id='cloud-request-review';label='Find cloud recovery request';primary=$false},
    @{id='repair-backup';label='Review repair backup';primary=$false},
    @{id='repair-test';label='Test isolated repair';primary=$false},
    @{id='repair-review';label='Review protected repair';primary=$false}
   )
  }
  $primaryIndex=0;$advancedIndex=0
  foreach ($item in $items) {
   $button=New-Object Windows.Forms.Button
   $button.Text=$item.label
   $button.Tag=$item.id
   $button.FlatStyle='Flat'
   $button.FlatAppearance.BorderColor=[Drawing.Color]::FromArgb(190,198,208)
   if ($item.primary) {
    $button.SetBounds((12+$primaryIndex*278),16,264,54)
    $primaryIndex++
    $button.BackColor=[Drawing.Color]::FromArgb(24,51,79);$button.ForeColor=[Drawing.Color]::White
    $quickActionsTab.Controls.Add($button)
   } else {
    $button.SetBounds((12+($advancedIndex%2)*270), (12+[int][Math]::Floor($advancedIndex/2)*48),258,42)
    $advancedIndex++
    $button.BackColor=[Drawing.Color]::White
    $advancedPanel.Controls.Add($button)
   }
   $button.Add_Click({param($sender,$eventArgs) $parent=$sender.FindForm();$parent.Tag=[string]$sender.Tag;$parent.DialogResult=[Windows.Forms.DialogResult]::OK})
  }
  $homeHelp=New-Object Windows.Forms.Label
  $homeHelp.SetBounds(12,82,544,58)
  $homeHelp.ForeColor=[Drawing.Color]::FromArgb(71,85,105)
  $homeHelp.Text=if ($Stopped) {'The application is stopped for maintenance. Select an action to continue or cancel preparation safely.'} else {'Choose an update or database review only when needed. Advanced tools are intended for administrators and support.'}
  $quickActionsTab.Controls.Add($homeHelp)
  $footer=New-Object Windows.Forms.Label
  $footer.SetBounds(26,418,430,38)
  $footer.ForeColor=[Drawing.Color]::FromArgb(71,85,105)
  $footer.Text='RS Nextward | Diagnostic status only. Protected actions verify independently.'
  $form.Controls.Add($footer)
  $close=New-Object Windows.Forms.Button
  $close.Text='Close';$close.SetBounds(482,418,130,38);$close.DialogResult='Cancel'
  $close.FlatStyle='Flat';$close.BackColor=[Drawing.Color]::White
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
 $billingDetailsShown=$false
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
  # Route a stopped, busy desktop session directly to its protected review.
  # This presentation check grants no startup authority and the native review
  # independently checks the process, registration, evidence and database.
  $busyStopped=$false
  if (-not $ordinary -and (Test-Path -LiteralPath (Join-Path $control 'instance.json'))) {
   try {
    $instancePath=Join-Path $control 'instance.json'
    Assert-ArsAdapterPlainPath $instancePath
    $instance=Get-Item -LiteralPath $instancePath -Force
    if ($instance.PSIsContainer -or $instance.Length -lt 1 -or $instance.Length -gt 8192) {throw 'Invalid instance evidence.'}
    $record=Get-Content -LiteralPath $instancePath -Raw|ConvertFrom-Json
    if ($record.schema -eq 1 -and $record.project -ieq $root -and $record.pipe -cmatch '^ars-pos-[a-f0-9]{32}$' -and ($record.pid -is [int] -or $record.pid -is [long]) -and $record.pid -gt 0 -and $record.pid -le [int]::MaxValue) {
     $checkpointPath=Join-Path $control ('session-checkpoint-'+$record.pipe.Substring(8)+'.json')
     Assert-ArsAdapterPlainPath $checkpointPath
     $checkpointFile=Get-Item -LiteralPath $checkpointPath -Force
     if ($checkpointFile.PSIsContainer -or $checkpointFile.Length -lt 1 -or $checkpointFile.Length -gt 65536) {throw 'Invalid checkpoint evidence.'}
     $checkpoint=Get-Content -LiteralPath $checkpointPath -Raw|ConvertFrom-Json
     $retainedCommit=@(Get-ChildItem -LiteralPath $control -Force -ErrorAction Stop|Where-Object Name -like 'commit-intent-*').Count -gt 0
     $busyStopped=$checkpoint.pid -eq $record.pid -and $checkpoint.pipe -ceq $record.pipe -and ($checkpoint.phase -ceq 'busy' -or $retainedCommit) -and @(Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId = '+[int]$record.pid) -ErrorAction Stop).Count -eq 0 -and @(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object LocalPort -eq 3000).Count -eq 0
    }
   } catch {}
  }
  if ($busyStopped) {
   if (Show-ArsSetupPage 'Previous session interrupted' 'ARS retained your database and previous session records. The application is stopped. Check the database and retained transaction outcomes before attempting recovery. No invoices will be replayed or deleted.' 'Check previous session') {
    try {
     . (Join-Path $operationScripts 'windows-desktop-restart-review.ps1')
     $observation=Get-ArsInterruptedDesktopObservation $root (Split-Path -Parent $control)
     $message="Database identity and exclusive access verified. Retained transaction records: $($observation.intentCount)."+[Environment]::NewLine+"Committed: $($observation.counts.committed); rolled back: $($observation.counts.aborted); unknown: $($observation.counts.unknown); in progress: $($observation.counts.inProgress)."+[Environment]::NewLine+"Saved editable invoice drafts: $($observation.business.savedDraftCount)."+[Environment]::NewLine+$(if ($observation.business.state -ceq 'structural-checks-matched') {'Nine structural business checks found no exceptions.'} else {'Structural business checks found exceptions. Support review is required.'})+[Environment]::NewLine+'The previous session is still not proven settled. No data was changed. Billing remains stopped pending recovery review.'
     [void][Windows.Forms.MessageBox]::Show($message,$title,'OK','Information')
    } catch {
     [void][Windows.Forms.MessageBox]::Show('The protected review could not be completed. All evidence is retained. Do not reset the database or delete the previous session records. Contact RS Nextward.',$title,'OK','Warning')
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
  # Take the direct read-only route only after higher-priority interruptions.
  # Older registered operations keep their original invocation contract.
  if (-not $ordinary -and -not $mayHaveHold -and -not $interruption -and
      -not $RegisteredOriginalProject -and -not $billingDetailsShown) {
   $incident=Join-Path (Split-Path -Parent $control) 'runtime\.ars-writer-loss.json'
   if (Test-Path -LiteralPath $incident -PathType Leaf) {
    $billingDetailsShown=$true
    $maintenanceStage='checking previous session'
    $choice=@(& (Join-Path $operationScripts 'show-windows-recovery-center.ps1') -FromBillingHold)
    if ($choice.Count -eq 1 -and $choice[0] -ceq 'maintenance-menu') {continue}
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
    $node=Resolve-ArsPlainNodeExecutable
    $entry=Join-Path $operationScripts 'windows-cloud-request-review.mjs'
    Assert-ArsAdapterPlainPath $node
    Assert-ArsAdapterPlainPath $entry
    $raw=@(& $node $entry '--discover')
    if ($LASTEXITCODE -ne 0 -or $raw.Count -ne 1) {throw 'Recovery discovery failed.'}
    $reviewed=$raw[0]|ConvertFrom-Json
    if ($reviewed.schema -ne 1 -or $reviewed.kind -cne 'windows-cloud-request-discovery' -or $reviewed.operationalRecoveryAuthorized -isnot [bool] -or $reviewed.operationalRecoveryAuthorized) {throw 'Unexpected recovery discovery result.'}
    if ($reviewed.status -ceq 'none') {
     [void][Windows.Forms.MessageBox]::Show('No eligible saved recovery request found. Prepare a verified cloud recovery request in the POS first.',$title,'OK','Information')
    } elseif ($reviewed.status -ceq 'multiple') {
     [void][Windows.Forms.MessageBox]::Show('Multiple verified requests exist. No backup was selected automatically. Contact support before proceeding.',$title,'OK','Warning')
    } elseif ($reviewed.status -ceq 'ready' -and $reviewed.request.requestDigest -cmatch '^[a-f0-9]{64}$' -and $reviewed.request.shutdownAuthorized -is [bool] -and -not $reviewed.request.shutdownAuthorized -and $reviewed.request.startupAllowed -is [bool] -and -not $reviewed.request.startupAllowed -and $reviewed.request.operationalRecoveryAuthorized -is [bool] -and -not $reviewed.request.operationalRecoveryAuthorized) {
     $request=$reviewed.request
     $uuid='^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
     if ($request.requestId -cnotmatch $uuid -or $request.copyId -cnotmatch $uuid -or $request.drillId -cnotmatch $uuid -or $request.stem -cnotmatch '^ars-[A-Za-z0-9_-]{1,140}-with-uploads$') {throw 'Invalid reviewed recovery identifiers.'}
     $selectionEntry=Join-Path $operationScripts 'windows-cloud-selection-entry.mjs'
     Assert-ArsAdapterPlainPath $selectionEntry
     $policyRaw=@(& $node $selectionEntry '--status')
     if ($LASTEXITCODE -ne 0 -or $policyRaw.Count -ne 1) {throw 'Cloud recovery policy unavailable.'}
     $policy=$policyRaw[0]|ConvertFrom-Json
     if ($policy.schema -ne 1 -or $policy.kind -cne 'windows-cloud-selection-policy' -or $policy.enabled -isnot [bool]) {throw 'Invalid cloud recovery policy.'}
     if (-not $policy.enabled) {
      [void][Windows.Forms.MessageBox]::Show('Recovery request verified. Full restoration is not enabled in this release. The POS and original database will not be changed.',$title,'OK','Information')
      continue
     }
     $question='Restore the verified backup '+$request.stem+'? Save unfinished work first. ARS will stop billing, preserve the original database, verify the restored candidate and reopen only after readiness checks. If candidate readiness fails, the original database will be verified before reopening.'
     if ([Windows.Forms.MessageBox]::Show($question,$title,'YesNo','Question','Button2') -ne 'Yes') {continue}
     $binding=Get-ArsCloudShutdownBinding $root $control
     $entries=@(Get-ChildItem -LiteralPath $control -Force -ErrorAction Stop)
     if (@($entries|Where-Object {$_.Name -in @('maintenance.json','maintenance-shutdown.json')}).Count -eq 0) {
      if (@($entries|Where-Object {$_.Name -match '^(activation\.json|handoff-pending\.json|installed-update-pending\.json|cloud-recovery-pending\.json|runtime-switch|switch-journal|repair-interrupted\.json|runtime-activation-interrupted\.json|runtime-migration-interrupted\.json|runtime-active\.json|runtime-previous\.json|runtime-failed-candidate\.json|release-selection\.json|journal-history-|handoff-stage-|handoff-closure)'}).Count) {throw 'Unrelated maintenance evidence blocks cloud shutdown.'}
      Stop-ArsInstalledLifecycle $binding
     }
     $null=Assert-ArsPreActivationCancellation $binding
     $again=@(& $node $entry $request.requestId)
     if ($LASTEXITCODE -ne 0 -or $again.Count -ne 1) {throw 'Recovery request changed after shutdown.'}
     $current=$again[0]|ConvertFrom-Json
     if ($current.schema -ne 1 -or $current.kind -cne 'windows-cloud-request-review' -or $current.requestId -cne $request.requestId -or $current.requestDigest -cne $request.requestDigest -or $current.copyId -cne $request.copyId -or $current.drillId -cne $request.drillId -or $current.stem -cne $request.stem -or $current.shutdownAuthorized -isnot [bool] -or $current.shutdownAuthorized -or $current.startupAllowed -isnot [bool] -or $current.startupAllowed -or $current.operationalRecoveryAuthorized -isnot [bool] -or $current.operationalRecoveryAuthorized) {throw 'Recovery review changed after shutdown.'}
     $null=Assert-ArsPreActivationCancellation $binding
     $stage=Join-Path $operationScripts 'prepare-windows-cloud-rollback.ps1'
     Assert-ArsAdapterPlainPath $stage
     $result=@(& $stage -Stem $request.stem -CopyId $request.copyId -DrillId $request.drillId -Confirmation 'STAGE VERIFIED CLOUD CANDIDATE' -RequestId $request.requestId -RequestDigest $request.requestDigest)
     if ($result.Count -ne 1 -or $result[0] -cnotmatch '^ARS_CLOUD_ROLLBACK_FOLDER=.+$') {throw 'Recovery preparation result could not be verified.'}
     $folder=$result[0].Substring('ARS_CLOUD_ROLLBACK_FOLDER='.Length)
     $parent=Join-Path (Split-Path -Parent $control) 'cloud-recovery-rollback'
     if ([IO.Path]::GetFullPath($folder) -ine $folder -or (Split-Path -Parent $folder) -ine $parent -or (Split-Path -Leaf $folder) -cnotmatch $uuid) {throw 'Invalid staged recovery location.'}
     Assert-ArsAdapterPlainPath $folder
     $recoveryId=Split-Path -Leaf $folder
     $handoffPath=Join-Path $folder 'cloud-candidate-handoff.json'
     Assert-ArsAdapterPlainPath $handoffPath
     $handoffFile=Get-Item -LiteralPath $handoffPath -Force
     if ($handoffFile.PSIsContainer -or $handoffFile.Length -lt 1 -or $handoffFile.Length -gt 65536) {throw 'Invalid staged recovery evidence.'}
     $handoff=Get-Content -LiteralPath $handoffPath -Raw|ConvertFrom-Json
     if ($handoff.kind -cne 'windows-cloud-prepared-candidate' -or $handoff.recoveryId -cne $recoveryId -or $handoff.maintenanceRequestId -cne $request.requestId -or $handoff.maintenanceRequestDigest -cne $request.requestDigest -or $handoff.originalPreserved -isnot [bool] -or -not $handoff.originalPreserved -or $handoff.operationalRecoveryAuthorized -isnot [bool] -or $handoff.operationalRecoveryAuthorized) {throw 'Staged recovery request differs.'}
     $closed=@(& $node $selectionEntry $recoveryId 'select' 'SELECT VERIFIED CLOUD CANDIDATE')
     if ($LASTEXITCODE -ne 0 -or $closed.Count -ne 1) {throw 'Protected recovery completion unavailable.'}
     $final=$closed[0]|ConvertFrom-Json
     if ($final.schema -ne 1 -or $final.kind -cne 'windows-cloud-selection-result' -or $final.status -cne 'operational' -or $final.recoveryId -cne $recoveryId -or $final.operationalReady -isnot [bool] -or -not $final.operationalReady -or $final.protectedReadinessVerified -isnot [bool] -or -not $final.protectedReadinessVerified -or $final.selection -cnotin @('candidate','previous')) {throw 'Operational recovery result could not be verified.'}
     $message=if ($final.selection -ceq 'candidate') {'Verified cloud recovery completed. The POS is ready.'} else {'The recovered database did not pass readiness. The original database was restored and verified; the POS is ready.'}
     [void][Windows.Forms.MessageBox]::Show($message,$title,'OK','Information')
     break
    } else {throw 'Invalid recovery discovery status.'}
   } catch {
    [void][Windows.Forms.MessageBox]::Show('Recovery review or preparation could not be verified. Retain all existing data and evidence. Do not retry a claimed request or restart billing without verification.',$title,'OK','Warning')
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
