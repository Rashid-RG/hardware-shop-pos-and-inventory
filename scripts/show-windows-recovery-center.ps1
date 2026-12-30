# Offline recovery center; isolated tests and review evidence only, no POS startup, live restore or marker clearance.
param([switch]$FromBillingHold,[switch]$OfferNormalRetry)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
. (Join-Path $PSScriptRoot 'windows-runtime-paths.ps1')
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
$form=New-Object Windows.Forms.Form
$form.Text='ARS Distributors | RS Nextward'
$form.AutoScaleMode='Dpi'
$form.Font=New-Object Drawing.Font('Segoe UI',10)
$form.ClientSize=New-Object Drawing.Size(720,690)
$form.StartPosition='CenterScreen'
$form.FormBorderStyle='Sizable'
$form.MaximizeBox=$true
$form.AutoScroll=$true
. (Join-Path $PSScriptRoot 'windows-maintenance-viewport.ps1')
Enable-ArsMaintenanceViewport $form
$form.BackColor=[Drawing.Color]::White
$title=New-Object Windows.Forms.Label
$title.Text='Database Recovery Center'
$title.Font=New-Object Drawing.Font('Segoe UI',20,[Drawing.FontStyle]::Bold)
$title.SetBounds(24,18,590,42)
$form.Controls.Add($title)
$sub=New-Object Windows.Forms.Label
$sub.Text='ARS Distributors  |  Billing safety check'
$sub.ForeColor=[Drawing.Color]::DimGray
$sub.SetBounds(26,64,590,25)
$form.Controls.Add($sub)
$status=New-Object Windows.Forms.TextBox
$status.Multiline=$true
$status.ReadOnly=$true
$status.ScrollBars='Vertical'
$status.WordWrap=$true
$status.TabStop=$true
$status.BackColor=[Drawing.Color]::White
$status.Text='Checking billing. You do not need to fill in a form.'
$status.SetBounds(26,102,650,300)
$form.Controls.Add($status)
$notice=New-Object Windows.Forms.Label
$notice.Text='Normal billing remains blocked until all required recovery checks pass.'
$notice.ForeColor=[Drawing.Color]::DarkRed
$notice.SetBounds(26,406,650,40)
$form.Controls.Add($notice)
$refresh=New-Object Windows.Forms.Button
$refresh.Text='Check again'
$refresh.SetBounds(26,450,145,36)
$form.Controls.Add($refresh)
# The dialog may return a request to retry ordinary startup. It cannot grant it.
$retryShop=New-Object Windows.Forms.Button
$retryShop.Text='Recover my shop'
$retryShop.SetBounds(179,450,205,36)
$retryShop.Visible=$false
$form.Controls.Add($retryShop)
$retryShop.Add_Click({
 if (-not $OfferNormalRetry -or $FromBillingHold -or $advancedRecovery.Checked -or -not $retryShop.Visible -or -not $refresh.Enabled) {return}
 $retryShop.Enabled=$false
 $form.Tag='retry-normal-start'
 $form.Close()
})
$close=New-Object Windows.Forms.Button
$close.Text='Close'
$close.SetBounds(554,450,120,36)
$form.Controls.Add($close)
$activation=New-Object Windows.Forms.Button
$activation.Text='Activation review'
$activation.SetBounds(26,530,205,36)
$form.Controls.Add($activation)
$activation.Add_Click({
 try { & (Join-Path $PSScriptRoot 'show-windows-activation-review.ps1') }
 catch { [void][Windows.Forms.MessageBox]::Show('Activation review unavailable.','ARS Distributor') }
})
$close.Add_Click({$form.Close()})
function Get-ArsRestartMessage($Result) {
 if ($Result.state -is [string] -and $Result.state -ceq 'incident-restarted' -and
     ($Result.processId -is [int] -or $Result.processId -is [long]) -and $Result.processId -gt 0 -and
     $Result.operationalReady -is [bool] -and $Result.operationalReady -and
     $Result.businessTrafficConfirmed -is [bool] -and $Result.businessTrafficConfirmed -and
     $Result.restartResultRetained -is [bool] -and $Result.restartResultRetained -and
     $Result.liveRestorePerformed -is [bool] -and -not $Result.liveRestorePerformed) {
  return 'Recovery completed. The verified POS is ready for normal billing.'
 }
 return 'ARS-RESTART | Billing status is unconfirmed. Leave the current window open. Do not restart or repeat a sale or payment. Contact support.'
}
function Get-ArsRecoveryContext {
  $project=Split-Path -Parent $PSScriptRoot
  $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
  $control=Join-Path $state 'desktop-control'
  $registration=Join-Path $state 'runtime-registration.json'
  if ((Test-Path -LiteralPath $registration) -or (Test-Path -LiteralPath (Join-Path $state 'runtime'))) {
   # Registered storage is bound to the original installation, not the selected
   # versioned release. The existing read-only resolver verifies both the
   # original registration and the managed selection (including server hash).
   # This is a runtime observation only; recovery authorization is unchanged.
   $root=Get-ArsWindowsBackupRuntimeRoot $project
  } else {
   $root=Get-ArsWindowsRuntimeRoot $project
  }
  $binding=Join-Path $control 'database-binding.json'
  $previousRuntime=[Environment]::GetEnvironmentVariable('ARS_RUNTIME_ROOT','Process')
  try {
   if ($root -ine $project) {$env:ARS_RUNTIME_ROOT=$root}
   $verified=(@(& (Join-Path $PSScriptRoot 'windows-database-binding.ps1')) -join [Environment]::NewLine) | ConvertFrom-Json
  } finally {[Environment]::SetEnvironmentVariable('ARS_RUNTIME_ROOT',$previousRuntime,'Process')}
  if ($verified.schema -ne 1 -or $verified.bindingMatched -ne $true -or $verified.activationAllowed -ne $false) { throw 'Binding unavailable.' }
  $file=Get-Item -LiteralPath $binding -Force
  if ($file.PSIsContainer -or $file.Length -gt 8192 -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid binding.' }
  $saved=Get-Content -LiteralPath $binding -Raw | ConvertFrom-Json
  if ($saved.schema -ne 1 -or $saved.database -cnotin @('hardware_pos','hardware_pos_ars') -or $saved.port -ne 5433 -or $saved.systemIdentifier -cnotmatch '^[0-9]{1,20}$' -or $saved.databaseOid -cnotmatch '^[0-9]{1,10}$') { throw 'Invalid identity.' }
  return [pscustomobject]@{root=$root;saved=$saved}
}
$backupTest=New-Object Windows.Forms.Button
$backupTest.Text='Test backup'
$backupTest.SetBounds(244,530,205,36)
$form.Controls.Add($backupTest)
$backupTest.Add_Click({
 $backupTest.Enabled=$false;$refresh.Enabled=$false;$activation.Enabled=$false
 try {
  $context=Get-ArsRecoveryContext
  $picker=New-Object Windows.Forms.OpenFileDialog
  try {
   $picker.InitialDirectory=Join-Path $context.root 'backups'
   $picker.Filter='ARS backup (*.dump)|*.dump'
   $picker.CheckFileExists=$true;$picker.Multiselect=$false
   if ($picker.ShowDialog($form) -ne [Windows.Forms.DialogResult]::OK) {return}
   $chosen=[IO.Path]::GetFullPath($picker.FileName)
  } finally {$picker.Dispose()}
  if ((Split-Path -Parent $chosen) -ine (Join-Path $context.root 'backups')) {throw 'Choose a backup from the registered backup directory.'}
  if ([Windows.Forms.MessageBox]::Show('Test this backup in a separate temporary database? Your operational database will not be restored or changed.','ARS Distributor','YesNo','Question') -ne 'Yes') {return}
  $status.Text='Verifying and restoring the backup in an isolated database. Keep this window open.';$status.Refresh()
  $node=(Resolve-ArsPlainNodeExecutable)
  $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-backup-test.mjs') $context.root (Split-Path -Leaf $chosen) 'TEST ISOLATED BACKUP' 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Backup test failed.'}
  $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($result.restoreTestPassed -ne $true -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Unexpected test result.'}
  $status.Text='Backup restore test passed. Database and applicable uploaded files verified. Report retained. Normal startup remains blocked until incident reconciliation and authorization.'
 } catch {$status.Text='Backup test unavailable or failed. No operational database restore was performed. Retain all evidence and contact support.'}
 finally {$backupTest.Enabled=$true;$refresh.Enabled=$true;$activation.Enabled=$true}
})
# One review dialog, preserving all five independent operator findings.
# No automatic attestation, credential input, recovery approval or file write.
function Read-ArsIncidentReviewNotes([Windows.Forms.Form]$Owner,[string]$ArchiveName) {
 $dialog=New-Object Windows.Forms.Form
 $dialog.Text='ARS | Incident review'
 $dialog.AutoScaleMode='Dpi'
 $dialog.Font=$Owner.Font
 $dialog.ClientSize=[Drawing.Size]::new(690,610)
 $dialog.StartPosition='CenterParent'
 $dialog.BackColor=[Drawing.Color]::White
 Enable-ArsMaintenanceViewport $dialog
 $inputs=[ordered]@{}
 $choices=[ordered]@{}
 try {
  $intro=New-Object Windows.Forms.Label
  $intro.Text='Compare each item with the original records. Choose only what you can confirm. Leave out passwords and customer details.'
  $intro.SetBounds(20,14,645,48);$dialog.Controls.Add($intro)
  $backupLabel=New-Object Windows.Forms.Label
  $backupLabel.Text='Backup  '+$ArchiveName
  $backupLabel.SetBounds(20,66,645,48);$dialog.Controls.Add($backupLabel)
  $referenceLabel=New-Object Windows.Forms.Label
  $referenceLabel.Text='Record reference for these checks (e.g. day book and page)'
  $referenceLabel.SetBounds(20,118,645,25);$dialog.Controls.Add($referenceLabel)
  $reference=New-Object Windows.Forms.TextBox
  $reference.Name='recordReference'
  $reference.MaxLength=160
  $reference.SetBounds(20,146,645,28);$dialog.Controls.Add($reference)
  $prompts=[ordered]@{
   previousSession='Last session settled'
   invoices='Last invoices'
   payments='Payments and balances'
   inventory='Stock changes'
   accounting='Accounting entries'
  }
  foreach ($column in @(@('Item',20),@('Result',212),@('Extra detail (optional)',400))) {
   $heading=New-Object Windows.Forms.Label
   $heading.Text=$column[0]
   $heading.SetBounds($column[1],192,190,26);$dialog.Controls.Add($heading)
  }
  $index=0
  foreach ($key in $prompts.Keys) {
   $y=225+54*$index
   $label=New-Object Windows.Forms.Label
   $label.Text=$prompts[$key]
   $label.SetBounds(20,$y,190,44);$dialog.Controls.Add($label)
   $choice=New-Object Windows.Forms.ComboBox
   $choice.Name=$key
   $choice.AccessibleName=$prompts[$key]
   $choice.DropDownStyle='DropDownList'
   $positive=if ($key -eq 'previousSession') {'Settled'} else {'Matches'}
   $choice.Items.AddRange([object[]]@($positive,'Difference found','Unable to verify'))
   $choice.SelectedIndex=-1
   $choice.SetBounds(212,$y,178,30);$dialog.Controls.Add($choice)
   $choices[$key]=$choice
   $input=New-Object Windows.Forms.TextBox
   $input.AccessibleName=$prompts[$key]+' additional detail'
   $input.MaxLength=2000
   $input.SetBounds(400,$y,265,28);$dialog.Controls.Add($input)
   $inputs[$key]=$input
   $index++
  }
  $message=New-Object Windows.Forms.Label
  $message.Text='All five findings are required. Saving this review does not unlock billing.'
  $message.ForeColor=[Drawing.Color]::DarkRed
  $message.SetBounds(20,512,645,38);$dialog.Controls.Add($message)
  $save=New-Object Windows.Forms.Button
  $save.Text='Review and continue'
  $save.SetBounds(340,557,195,36);$dialog.Controls.Add($save)
  $cancel=New-Object Windows.Forms.Button
  $cancel.Text='Cancel';$cancel.DialogResult=[Windows.Forms.DialogResult]::Cancel
  $cancel.SetBounds(545,557,120,36);$dialog.Controls.Add($cancel)
  $dialog.CancelButton=$cancel
  $dialog.AcceptButton=$save
  $notes=[ordered]@{}
  $save.Add_Click({
   $record=$reference.Text.Trim()
   if ([string]::IsNullOrWhiteSpace($record) -or $record.Length -gt 160 -or $record -match '[\x00-\x1f\x7f]') {
    $message.Text='Enter the reference for the records you reviewed.'
    [void]$reference.Focus()
    return
   }
   foreach ($key in $inputs.Keys) {
    if ($choices[$key].SelectedIndex -lt 0) {
     $message.Text='Choose a result for '+$prompts[$key]+'.'
     [void]$choices[$key].Focus()
     return
    }
    $value=$prompts[$key]+' - '+$choices[$key].SelectedItem+' | Record '+$record
    $detail=$inputs[$key].Text.Trim()
    if ($detail) {$value+=' | '+$detail}
    if ([string]::IsNullOrWhiteSpace($value) -or $value.Length -gt 2000 -or $value -match '[\x00-\x1f\x7f]') {
     $message.Text='Shorten the entry or remove special characters.'
     [void]$inputs[$key].Focus()
     return
    }
    $notes[$key]=$value
   }
   $dialog.DialogResult=[Windows.Forms.DialogResult]::OK
   $dialog.Close()
  })
  if ($dialog.ShowDialog($Owner) -ne [Windows.Forms.DialogResult]::OK) {return}
  if ($notes.Count -ne 5) {throw 'Missing review findings.'}
  return $notes
 } finally {
  foreach ($field in $inputs.Values) {$field.Clear()}
  $dialog.Dispose()
 }
}
# Never send someone through a second review for the same incident.
# These are display choices only. No result here releases the billing hold.
# Match only the full eight-section profile. Display only, never clearance.
function Test-ArsCreditReviewProfile($Data) {
 $r=$Data.reconciliation
 $expected=@{business='selected-checks-match';financial='credit-review';stockPayables='estimate-review';partnerPayroll='selected-checks-match';partner='inactive-verified';imports='inactive-verified';payroll='inactive-verified';inventory='stock-link-review'}
 if ($null -eq $r.sections -or @($r.sections.PSObject.Properties).Count -ne 8 -or
     $r.allSectionsAvailable -isnot [bool] -or -not $r.allSectionsAvailable -or
     $r.consistentAcrossSections -isnot [bool] -or -not $r.consistentAcrossSections -or
     $r.reviewHints.recentInvoice -cne 'credit-linked' -or $Data.unresolvedFindings) {return $false}
 foreach ($key in $expected.Keys) {
  if ($r.sections.$key -isnot [string] -or $r.sections.$key -cne $expected[$key]) {return $false}
 }
 return $true
}
function Test-ArsSetupReviewProfile($Data) {
 $r=$Data.reconciliation
 $expected=@{business='selected-checks-match';financial='zero-balance-review';stockPayables='estimate-review';partnerPayroll='selected-checks-match';partner='inactive-verified';imports='inactive-verified';payroll='inactive-verified';inventory='initial-stock-review'}
 if ($null -eq $r.sections -or @($r.sections.PSObject.Properties).Count -ne 8 -or
     $r.allSectionsAvailable -isnot [bool] -or -not $r.allSectionsAvailable -or
     $r.consistentAcrossSections -isnot [bool] -or -not $r.consistentAcrossSections -or
     $r.reviewHints.recentInvoice -isnot [string] -or $r.reviewHints.recentInvoice -cne 'empty' -or $Data.unresolvedFindings) {return $false}
 foreach ($key in $expected.Keys) {
  if ($r.sections.$key -isnot [string] -or $r.sections.$key -cne $expected[$key]) {return $false}
 }
 return $true
}
function Get-ArsReviewGuidance($Data) {
 if ($Data.state -cnotin @('preflight-blocked','preflight-matched-review-required') -or
     $Data.startupAllowed -ne $false -or $Data.recoveryAllowed -ne $false -or
     $Data.checks.incidentRetained -ne $true -or $Data.checks.databaseIdentityMatched -ne $true -or
     $Data.checks.noDatabaseActivityObserved -ne $true -or $Data.reconciliation.consistentAcrossSections -ne $true) {
  return 'Run diagnostics before continuing. Billing remains paused.'
 }
 if ($Data.checks.evidenceIntegrityMatched -eq $true) {
  if ((Test-ArsCreditReviewProfile $Data) -or (Test-ArsSetupReviewProfile $Data)) {return 'A review is already on file. Run diagnostics to check its status. Keep the backup.'}
  foreach ($key in @('business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory')) {
   if ($Data.reconciliation.sections.$key -cnotin @('selected-checks-match','estimate-review')) {
    return 'Contact RS Nextward support (ARS-REVIEW). An existing review has unresolved checks. Keep the backup. No new form or backup is needed.'
   }
  }
  return 'A review is already on file. Run diagnostics to check its status. Keep the backup.'
 }
 if ($Data.reviewEntry -cne 'new' -or $Data.checks.evidenceIntegrityMatched -ne $false -or $Data.checks.restoreReceiptMatched -ne $false) {
  return 'Contact RS Nextward support (ARS-EVIDENCE). Existing review files could not be verified. Keep all files.'
 }
 return ''
}
$script:verifiedReviewArchive=''
$script:verifiedReviewIncident=''
function Test-ArsReviewSuggestion($Data) {
 return ($script:verifiedReviewIncident -cmatch '^[a-f0-9]{64}$' -and $script:verifiedReviewIncident -ceq $Data.reviewIncident -and
         $script:verifiedReviewArchive -cmatch '^ars-[A-Za-z0-9_-]+-with-uploads\.dump$')
}
$review=New-Object Windows.Forms.Button
$review.Text='Prepare incident review'
$review.SetBounds(26,578,205,36)
$form.Controls.Add($review)
$review.Add_Click({
 $review.Enabled=$false;$backupTest.Enabled=$false;$refresh.Enabled=$false;$activation.Enabled=$false
 try {
  $context=Get-ArsRecoveryContext
  $node=(Resolve-ArsPlainNodeExecutable)
  $saved=$context.saved
  $status.Text='Checking the last session, backup and invoices. Keep ARS closed while the check runs.'
  $status.Refresh()
  $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-offline-diagnostics.mjs') $context.root $saved.database $saved.systemIdentifier $saved.databaseOid '--compare-held-timeout' 2>$null)
  $diagnostic=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($diagnostic.checks.databaseIdentityMatched -ne $true -or $diagnostic.checks.noDatabaseActivityObserved -ne $true) {
   $status.Text='Review preparation requires a verified database and a settled previous POS session. Do not force-stop the database. Contact RS Nextward support.'
   return
  }
  if ($diagnostic.timeoutReview) {
   $r=$diagnostic.timeoutReview
   if ($r.state -cne 'held-records-compared' -or $r.activity -cne 'unsettled-or-unknown' -or
       $r.observationOnly -ne $true -or $r.independentReviewRequired -ne $true -or
       $r.startupAllowed -ne $false -or $r.recoveryAllowed -ne $false -or $r.approvalGranted -ne $false) {
    $status.Text='The previous session could not be verified. Keep the backup and leave billing paused. Do not repeat the sale.'
    return
   }
   $status.Text='The last saved credit invoices, stock and balances match the incident backup. The interrupted task is unknown. Billing remains paused for independent review. Do not repeat the sale.'
   if ($r.delivery -cne 'no-uncertain-send-observed') {$status.Text+=' Check email delivery before resending.'}
   return
  }
  $guidance=Get-ArsReviewGuidance $diagnostic
  if ($guidance) {
   Set-ArsRecoveryRecommendation
   $status.Text=$guidance
   return
  }
  if (Test-ArsSetupReviewProfile $diagnostic) {
   if ([Windows.Forms.MessageBox]::Show('No sales or payments were found in the checked records. Compare customers and starting stock with your records. Ledger posting is off and stock value needs review. Continue to the incident review? Billing stays paused.','ARS starting stock review','YesNo','Question') -ne 'Yes') {return}
  }
  if (Test-ArsCreditReviewProfile $diagnostic) {
   if ([Windows.Forms.MessageBox]::Show('Compare the unpaid credit sale, customer balance and stock issue with the original records. No ledger valuation was verified. Continue to the incident review? Billing stays paused.','ARS credit sale review','YesNo','Question') -ne 'Yes') {return}
  }
  $picker=New-Object Windows.Forms.OpenFileDialog
  try {
   if (Test-ArsReviewSuggestion $diagnostic) {
    $picker.FileName=$script:verifiedReviewArchive
   }
   $picker.InitialDirectory=Join-Path $context.root 'backups'
   $picker.Filter='ARS backup (*.dump)|*.dump';$picker.CheckFileExists=$true;$picker.Multiselect=$false
   if ($picker.ShowDialog($form) -ne [Windows.Forms.DialogResult]::OK) {return}
   $chosen=[IO.Path]::GetFullPath($picker.FileName)
  } finally {$picker.Dispose()}
  if ((Split-Path -Parent $chosen) -ine (Join-Path $context.root 'backups')) {throw 'Choose a managed backup.'}
  $notes=Read-ArsIncidentReviewNotes $form (Split-Path -Leaf $chosen)
  if ($null -eq $notes) {return}
  $confirm='Retain these actual review findings? This does not authorize startup, recovery or a live restore.'
  if (@($notes.Values -cmatch '^[^|]+ - (Difference found|Unable to verify) [|] Record ').Count) {
   $confirm='Save these findings for support? A difference or incomplete check blocks approval. Saved findings cannot be replaced here. Keep the original records.'
  }
  if ([Windows.Forms.MessageBox]::Show($confirm,'ARS incident review','YesNo','Question') -ne 'Yes') {return}
  $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($notes|ConvertTo-Json -Compress)))
  $status.Text='Verifying and retaining incident review evidence...';$status.Refresh()
  $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-prepare-review.mjs') $context.root $saved.database $saved.systemIdentifier $saved.databaseOid (Split-Path -Leaf $chosen) $payload 'PREPARE INCIDENT REVIEW' 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Review preparation failed.'}
  $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($result.reviewRecorded -ne $true -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Unexpected review result.'}
  $status.Text='Next: Verify review and backup.'+[Environment]::NewLine+'Incident review evidence retained. Independent review and formal isolated restore receipt remain required. Normal startup is not authorized.'
  Set-ArsRecoveryRecommendation 'verifyReview'
 } catch {$status.Text='Review preparation blocked or failed. Existing evidence is retained. Contact RS Nextward support.'}
 finally {$review.Enabled=$true;$backupTest.Enabled=$true;$refresh.Enabled=$true;$activation.Enabled=$true}
})
$verifyReview=New-Object Windows.Forms.Button
$verifyReview.Text='Verify review and backup'
$verifyReview.SetBounds(244,578,205,36)
$form.Controls.Add($verifyReview)
$verifyReview.Add_Click({
 $verifyReview.Enabled=$false;$review.Enabled=$false;$backupTest.Enabled=$false;$refresh.Enabled=$false;$activation.Enabled=$false
 try {
  $context=Get-ArsRecoveryContext
  $saved=$context.saved
  if ([Windows.Forms.MessageBox]::Show('Verify the retained incident review, run its isolated restore test if needed, and retain reconciliation evidence? No live restore or restart is authorized.','ARS incident review','YesNo','Question') -ne 'Yes') {return}
  $status.Text='Verifying review, backup and reconciliation. Keep this window open.';$status.Refresh()
  $node=(Resolve-ArsPlainNodeExecutable)
  $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-review-workflow.mjs') $context.root $saved.database $saved.systemIdentifier $saved.databaseOid 'VERIFY INCIDENT REVIEW' 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Review verification failed.'}
  $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($result.state -cne 'review-evidence-ready' -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Unexpected review result.'}
  $lines=@('Isolated restore receipt verified.','Recovery review request retained.','Reconciliation snapshot retained.','')
  foreach ($key in @('business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory')) {$lines+=($key+': '+$result.sections.$key)}
  $lines+='';$lines+='Independent authorization and safe restart remain required.'
  $status.Text=(@('Next: Run diagnostics to check whether independent approval is available.','')+@($lines)) -join [Environment]::NewLine
  Set-ArsRecoveryRecommendation
 } catch {$status.Text='Review verification blocked or failed. Existing evidence is retained. Contact RS Nextward support.'}
 finally {$verifyReview.Enabled=$true;$review.Enabled=$true;$backupTest.Enabled=$true;$refresh.Enabled=$true;$activation.Enabled=$true}
})
function Read-ArsReviewCredentials([switch]$SupportRequest) {
 $dialog=New-Object Windows.Forms.Form
 $dialog.Text='Independent administrator review';$dialog.ClientSize=New-Object Drawing.Size(490,340);$dialog.StartPosition='CenterParent';$dialog.FormBorderStyle='FixedDialog';$dialog.MaximizeBox=$false;$dialog.MinimizeBox=$false
 $inputs=@()
 $labels=if ($SupportRequest) {@('Operator email','Operator password')} else {@('Operator email','Operator password','Independent reviewer email','Reviewer password','Original records review reference')}
 try {
  for ($i=0;$i -lt $labels.Count;$i++) {
   $label=New-Object Windows.Forms.Label;$label.Text=$labels[$i];$label.SetBounds(20,(12+55*$i),450,18);$dialog.Controls.Add($label)
   $input=New-Object Windows.Forms.TextBox;$input.SetBounds(20,(32+55*$i),450,24);$input.MaxLength=254
   if ($i -in @(1,3)) {$input.UseSystemPasswordChar=$true;$input.MaxLength=72}
   elseif ($i -eq 4) {$input.MaxLength=240}
   else {$input.MaxLength=160}
   $dialog.Controls.Add($input);$inputs+= $input
  }
  $ok=New-Object Windows.Forms.Button;$ok.Text='Verify review';$ok.DialogResult=[Windows.Forms.DialogResult]::OK;$ok.SetBounds(230,295,115,30);$dialog.Controls.Add($ok);$dialog.AcceptButton=$ok
  $cancel=New-Object Windows.Forms.Button;$cancel.Text='Cancel';$cancel.DialogResult=[Windows.Forms.DialogResult]::Cancel;$cancel.SetBounds(355,295,115,30);$dialog.Controls.Add($cancel);$dialog.CancelButton=$cancel
  if ($dialog.ShowDialog($form) -ne [Windows.Forms.DialogResult]::OK) {return}
  if ($SupportRequest) {return @{operator=@{email=$inputs[0].Text.Trim();password=$inputs[1].Text}}}
  return @{operator=@{email=$inputs[0].Text.Trim();password=$inputs[1].Text};reviewer=@{email=$inputs[2].Text.Trim();password=$inputs[3].Text};reference=$inputs[4].Text.Trim()}
 } finally {foreach ($input in $inputs) {$input.Clear()};$dialog.Dispose()}
}
$approval=New-Object Windows.Forms.Button
$approval.Text='Administrator / support review'
$approval.SetBounds(26,626,310,36)
$form.Controls.Add($approval)
# One explicit choice replaces two ambiguous Yes/No dialogs. No choice is
# preselected, and closing the dialog grants no approval or restart authority.
function Select-ArsReviewMethod([Windows.Forms.Form]$Owner) {
 $dialog=New-Object Windows.Forms.Form
 try {
  $dialog.Text='Choose recovery review method'
  $dialog.ClientSize=New-Object Drawing.Size(550,275)
  $dialog.StartPosition='CenterParent';$dialog.FormBorderStyle='FixedDialog'
  $dialog.MinimizeBox=$false;$dialog.MaximizeBox=$false;$dialog.ShowInTaskbar=$false
  $dialog.AutoScaleMode='Dpi';$dialog.Font=New-Object Drawing.Font('Segoe UI',10)
  $intro=New-Object Windows.Forms.Label
  $intro.SetBounds(20,15,510,50)
  $intro.Text='Choose one review method. This does not authorize billing or restart.'
  $dialog.Controls.Add($intro)
  $options=@(
   @{id='admin';label='Review with two independent administrators'},
   @{id='request';label='Create a request for RS Nextward support'},
   @{id='import';label='Import an existing signed support approval'}
  )
  $y=72
  foreach ($option in $options) {
   $button=New-Object Windows.Forms.Button
   $button.Text=$option.label;$button.Tag=$option.id
   $button.SetBounds(20,$y,510,40);$y+=46
   $button.Add_Click({param($sender,$eventArgs) $parent=$sender.FindForm();$parent.Tag=[string]$sender.Tag;$parent.DialogResult=[Windows.Forms.DialogResult]::OK})
   $dialog.Controls.Add($button)
  }
  $cancel=New-Object Windows.Forms.Button
  $cancel.Text='Cancel';$cancel.DialogResult='Cancel';$cancel.SetBounds(410,225,120,34)
  $dialog.Controls.Add($cancel);$dialog.CancelButton=$cancel;$dialog.ActiveControl=$cancel
  if ($dialog.ShowDialog($Owner) -eq 'OK') {return [string]$dialog.Tag}
  return 'cancel'
 } finally {$dialog.Dispose()}
}
function Get-ArsFollowupTopics($Details) {
 $f=$Details.followup
 if ($Details.state -cne 'approval-preflight-blocked' -or $Details.progress -cne 'operator-review' -or
     $Details.startupAllowed -isnot [bool] -or $Details.startupAllowed -or $Details.recoveryAllowed -isnot [bool] -or $Details.recoveryAllowed -or
     $f.status -cne 'missing' -or $f.incidentDigest -isnot [string] -or $f.incidentDigest -cnotmatch '^[a-f0-9]{64}$' -or
     $f.incidentDigest -cne $Details.reviewIncident -or $f.evidenceDigest -isnot [string] -or $f.evidenceDigest -cnotmatch '^[a-f0-9]{64}$') {return ''}
 $names=@{previousSession='Previous session';invoices='Invoices';payments='Payments';inventory='Stock';accounting='Accounting'}
 $topics=@()
 foreach ($key in @($f.topics)) {
  if ($key -isnot [string] -or $names.Keys -cnotcontains $key -or $topics -ccontains $names[$key]) {return ''}
  $topics+=$names[$key]
 }
 return ($topics -join ', ')
}
$approval.Add_Click({
 $approval.Enabled=$false;$verifyReview.Enabled=$false;$review.Enabled=$false;$backupTest.Enabled=$false;$refresh.Enabled=$false;$activation.Enabled=$false
 $credentials=$null;$payload=$null
 try {
  $context=Get-ArsRecoveryContext;$saved=$context.saved
  $node=(Resolve-ArsPlainNodeExecutable)
  $entry=Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs'
  # A blocked preflight is a normal diagnostic result, not native stderr.
  $diagnostic=@(& $node $entry $context.root $saved.database $saved.systemIdentifier $saved.databaseOid 'DIAGNOSE REVIEW APPROVAL')
  if ($LASTEXITCODE -ne 0) {throw 'Review unavailable.'}
  $details=($diagnostic -join [Environment]::NewLine)|ConvertFrom-Json
  if ($details.startupAllowed -ne $false -or $details.recoveryAllowed -ne $false -or $details.state -cnotin @('approval-preflight-blocked','approval-preflight-matched')) {throw 'Review unavailable.'}
  if ($details.state -ceq 'approval-preflight-blocked') {
   $allowed=@('operator-findings-unresolved','retained-evidence-unverified','incident-preflight-unverified','reconciliation-unavailable','reconciliation-incomplete-or-changed','review-unavailable')
   $sections=@('business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory')
   if (@($details.reasons | Where-Object {$_ -cnotin $allowed}).Count -or @($details.sections | Where-Object {$_ -cnotin $sections}).Count) {throw 'Review unavailable.'}
   $topics=Get-ArsFollowupTopics $details
   if ($topics) {
    $message="Have two administrators checked these items against the original records and resolved every difference?

$topics

Choose Yes only if all listed items agree. Enter one shared record reference without customer details. The original review stays on file. Billing stays paused."
    if ([Windows.Forms.MessageBox]::Show($message,'Record follow-up','YesNo','Question','Button2') -ne 'Yes') {return}
    $credentials=Read-ArsReviewCredentials
    if ($null -eq $credentials) {return}
    $credentials.confirmation='RECHECKED ORIGINAL RECORDS'
    $credentials.incidentDigest=$details.followup.incidentDigest
    $credentials.evidenceDigest=$details.followup.evidenceDigest
    $credentials.topics=@($details.followup.topics)
    $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($credentials|ConvertTo-Json -Depth 4 -Compress)))
    $raw=@($payload | & $node $entry $context.root $saved.database $saved.systemIdentifier $saved.databaseOid 'RECORD FINDING FOLLOWUP' 2>$null)
    if ($LASTEXITCODE -ne 0) {throw 'Follow-up unavailable.'}
    $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
    if ($result.state -cne 'followup-recorded' -or $result.observationOnly -ne $true -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Unexpected follow-up result.'}
    $status.Text='Follow-up recorded separately. Keep the original records for independent review. Billing stays paused.'
    return
   }
   if ($details.followup.status -ceq 'recorded') {
    if ($details.followup.comparison -ceq 'pending' -and $details.progress -ceq 'operator-review' -and
        @($details.sections).Count -eq 0 -and @($details.reasons).Count -eq 1 -and $details.reasons[0] -ceq 'operator-findings-unresolved') {
     $message='Compare every public table with an isolated restore? Both original administrators must confirm the same record reference. Billing will stay paused.'
     if ([Windows.Forms.MessageBox]::Show($message,'Verify saved follow-up','YesNo','Question','Button2') -ne 'Yes') {return}
     $credentials=Read-ArsReviewCredentials
     if ($null -eq $credentials) {return}
     $credentials.confirmation='COMPARE SAVED FOLLOWUP'
     $credentials.incidentDigest=$details.followup.incidentDigest
     $credentials.evidenceDigest=$details.followup.evidenceDigest
     $credentials.topics=@($details.followup.topics)
     $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($credentials|ConvertTo-Json -Depth 4 -Compress)))
     $status.Text='Comparing the saved follow-up and isolated backup. Keep this window open.';$status.Refresh()
     $raw=@($payload | & $node $entry $context.root $saved.database $saved.systemIdentifier $saved.databaseOid 'COMPARE SAVED FOLLOWUP' 2>$null)
     if ($LASTEXITCODE -ne 0) {throw 'Follow-up comparison unavailable.'}
     $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
     if ($result.state -cne 'protected-followup-observed' -or $result.observationOnly -ne $true -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Unexpected comparison result.'}
     $status.Text="Follow-up checked. $($result.tableCount) public tables matched. Keep the comparison for support. Billing stays paused."
     return
    }
    $status.Text='Follow-up already on file. Do not repeat the review. Contact support. Billing stays paused.'
    return
   }
   $status.Text='Approval remains blocked. Checks: '+($details.reasons -join ', ')+[Environment]::NewLine+'Sections requiring review: '+($details.sections -join ', ')+[Environment]::NewLine+'No recovery or startup authorized. Retain evidence; contact support.'
   return
  }
  $raw=@(& $node $entry $context.root $saved.database $saved.systemIdentifier $saved.databaseOid 'INSPECT REVIEW APPROVAL')
  if ($LASTEXITCODE -ne 0) {throw 'Review unavailable.'}
  $state=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($state.state -cne 'approval-review-ready' -or $state.startupAllowed -ne $false -or $state.recoveryAllowed -ne $false) {throw 'Review not ready.'}
  $choice=Select-ArsReviewMethod $form
  if ($choice -cnotin @('admin','request','import')) {return}
  if ($choice -cin @('request','import')) {
   $credentials=Read-ArsReviewCredentials -SupportRequest
   if ($null -eq $credentials) {return}
   $credentials.evidenceDigest=$state.evidenceDigest
   $action='EXPORT SUPPORT RECOVERY REQUEST'
   if ($choice -ceq 'import') {
    $picker=New-Object Windows.Forms.OpenFileDialog
    try {
     $picker.Title='Select signed recovery approval';$picker.Filter='JSON approval (*.json)|*.json';$picker.CheckFileExists=$true
     if ($picker.ShowDialog($form) -ne [Windows.Forms.DialogResult]::OK) {return}
     $credentials.approvalPath=$picker.FileName
    } finally {$picker.Dispose()}
    $action='IMPORT SUPPORT RECOVERY APPROVAL'
    if ($state.supportActivationAvailable -eq $true -and [Windows.Forms.MessageBox]::Show('Perform protected recovery and restart after verifying the signed approval and all database checks? No live database restore will be performed. Choose No to verify only.','Final recovery confirmation','YesNo','Warning') -eq 'Yes') {$action='CLOSE SIGNED SUPPORT INCIDENT'}
   }
   $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($credentials|ConvertTo-Json -Depth 4 -Compress)))
   $status.Text='Verifying support recovery evidence. Keep this window open.';$status.Refresh()
   $raw=@($payload | & $node $entry $context.root $saved.database $saved.systemIdentifier $saved.databaseOid $action 2>$null)
   if ($LASTEXITCODE -ne 0) {throw 'Support request unavailable.'}
   $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
   if ($action -ceq 'CLOSE SIGNED SUPPORT INCIDENT') {
    $status.Text=Get-ArsRestartMessage $result
    return
   }
   if ($action -ceq 'IMPORT SUPPORT RECOVERY APPROVAL') {
    if ($result.state -cne 'protected-support-review-observed' -or $result.supportApprovalRetained -ne $true -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Support approval not verified.'}
    $status.Text="Signed support review verified. Public tables matched: $($result.tableCount). Restart remains blocked."
    return
   }
   if ($result.state -cne 'support-request-retained' -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Unexpected support request.'}
   if ($result.requestDigest -isnot [string] -or $result.requestDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Missing request fingerprint.'}
   $status.Text=@('Share only this request JSON with the independent recovery reviewer.', $result.requestFile, 'Confirm this fingerprint separately with the reviewer.', $result.requestDigest, 'Use Import signed approval when the reviewer replies. Billing stays paused.') -join [Environment]::NewLine
   return
  }
  $summary=@();foreach ($key in @('business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory')) {$summary+=($key+': '+$state.sections.$key)}
  $message=($summary -join [Environment]::NewLine)+[Environment]::NewLine+[Environment]::NewLine+'Only continue if an independent reviewer has checked the original records. This records an approval observation, not permission to restart.'
  if ([Windows.Forms.MessageBox]::Show($message,'Independent incident review','YesNo','Question') -ne 'Yes') {return}
  $credentials=Read-ArsReviewCredentials
  if ($null -eq $credentials) {return}
  $credentials.evidenceDigest=$state.evidenceDigest
  $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($credentials|ConvertTo-Json -Depth 4 -Compress)))
  $action='VERIFY ADMIN REVIEW'
  if ($state.dualAdminActivationAvailable -eq $true -and [Windows.Forms.MessageBox]::Show('Perform protected recovery and restart after verifying both administrators and all database checks? No live database restore will be performed. Choose No to verify only.','Final recovery confirmation','YesNo','Warning') -eq 'Yes') {$action='CLOSE VERIFIED WRITER INCIDENT'}
  $status.Text='Verifying distinct administrator accounts and protected review...';$status.Refresh()
  $raw=@($payload | & $node $entry $context.root $saved.database $saved.systemIdentifier $saved.databaseOid $action 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Review verification failed.'}
  $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($action -ceq 'CLOSE VERIFIED WRITER INCIDENT') {
   $status.Text=Get-ArsRestartMessage $result
   return
  }
  if ($result.state -cne 'protected-review-observed' -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Protected review unavailable.'}
  $status.Text="Distinct administrator credentials verified. Public database tables matched: $($result.tableCount). Protected observation retained. Live recovery and startup remain blocked."
 } catch {$status.Text='Administrator review blocked or unavailable. Existing evidence retained. Contact RS Nextward support.'}
 finally {$credentials=$null;$payload=$null;$approval.Enabled=$true;$verifyReview.Enabled=$true;$review.Enabled=$true;$backupTest.Enabled=$true;$refresh.Enabled=$true;$activation.Enabled=$true}
})
function Invoke-ArsIdleRecoveryPreparation {
 $node=Resolve-ArsPlainNodeExecutable
 $status.Text='Checking protected writer recovery and reconstructing business state. Existing records are not being changed.';$status.Refresh()
 $raw=@(& $node (Join-Path $PSScriptRoot 'windows-idle-recovery-preparation-entry.mjs'))
 $exit=$LASTEXITCODE
 $idle=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($idle.schema -ne 1 -or $idle.startupAllowed -ne $false -or $idle.recoveryAllowed -ne $false -or $idle.operationalReady -ne $false -or $idle.accountingVerified -ne $false) {throw 'Unexpected protected preparation result.'}
 if ($exit -eq 0 -and $idle.state -ceq 'idle-preparation-verified' -and
     $idle.automaticReplayAllowed -eq $false -and $idle.tableCount -gt 0 -and
     $idle.baselineDigest -cmatch '^[a-f0-9]{64}$' -and
     $idle.hydrationReceiptDigest -cmatch '^[a-f0-9]{64}$' -and
     $idle.replacementWriterVerified -eq $true -and $idle.replacementReceiptDigest -cmatch '^[a-f0-9]{64}$' -and
     $idle.handoffRehearsed -eq $true -and $idle.handoffReceiptDigest -cmatch '^[a-f0-9]{64}$') {
  $status.Text="Idle recovery preparation verified. Public tables inspected: $($idle.tableCount). Replacement database session, business-state reconstruction and protected writer handoff rehearsal matched. No live restore or replay was performed. Billing remains protected; operational restart is not yet authorized."
  return
 }
 $stages=@('incident','idle-evidence','protected-drain','replacement-writer-review','registered-runtime')
 if ($idle.state -cne 'idle-preparation-blocked' -or $idle.stage -cnotin $stages) {throw 'Protected preparation unavailable.'}
 if ($idle.stage -ceq 'idle-evidence' -and $idle.idleExceptionReported -is [bool] -and $idle.idleExceptionReported) {
  $status.Text='ARS stopped the session safely. An application error occurred while no work was recorded as active. Billing remains paused. Run diagnostics for support. There is no need to stop the session again.'
  return
 }
 $status.Text='Automatic idle preparation could not be verified: '+$idle.stage+'. No restart or restore was performed. Use Run diagnostics for protected review. Do not repeat an unconfirmed transaction.'
}
$drain=New-Object Windows.Forms.Button
$drain.Text='Stop & check recovery'
$drain.SetBounds(350,626,324,36)
$form.Controls.Add($drain)
$drain.Add_Click({
 $form.Enabled=$false
 try {
  $context=Get-ArsRecoveryContext
  if (Test-Path -LiteralPath (Join-Path $context.root '.ars-writer-drain.json')) {
   $node=Resolve-ArsPlainNodeExecutable
   $status.Text='Checking the retained protected shutdown...';$status.Refresh()
   $raw=@(& $node (Join-Path $PSScriptRoot 'verify-windows-incident-drain.mjs'))
   if ($LASTEXITCODE -ne 0) {throw 'Retained protected shutdown unavailable.'}
   $retained=($raw -join [Environment]::NewLine)|ConvertFrom-Json
   if ($retained.state -cne 'retained-drain-verified' -or $retained.startupAllowed -ne $false -or $retained.recoveryAllowed -ne $false -or $retained.operationalReady -ne $false) {throw 'Retained shutdown not verified.'}
  } else {
   $status.Text='Requesting protected session shutdown. Keep this window open.';$status.Refresh()
   $result=& (Join-Path $PSScriptRoot 'stop-local.ps1') -IncidentReview
   if ($null -eq $result) {$status.Text='Session shutdown cancelled.';return}
   if ($result.state -cne 'incident-session-drained' -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Session drain unavailable.'}
  }
  Invoke-ArsIdleRecoveryPreparation
  Set-ArsRecoveryRecommendation
 } catch {$status.Text='Protected recovery preparation could not be verified. Existing evidence retained. Do not force-stop PostgreSQL or restart billing. Run diagnostics or contact support.'}
 finally {$form.Enabled=$true}
})
$freshBackup=New-Object Windows.Forms.Button
$freshBackup.Text='Create verified backup'
$freshBackup.SetBounds(462,530,212,36)
$form.Controls.Add($freshBackup)
$freshBackup.Add_Click({
 Set-ArsSupportSummary
 $form.Enabled=$false
 try {
  $context=Get-ArsRecoveryContext;$saved=$context.saved
  if ([Windows.Forms.MessageBox]::Show('Create a fresh protected backup and compare every public database table after an isolated restore? The POS must be stopped for incident review. Existing backups are retained. No live restore or startup will be performed.','ARS incident review','YesNo','Question') -ne 'Yes') {return}
  $script:verifiedReviewArchive=''
  $status.Text='Creating a protected backup and verifying every database table. Keep this window open.';$status.Refresh()
  $node=(Resolve-ArsPlainNodeExecutable)
  $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-final-backup.mjs') $context.root $saved.database $saved.systemIdentifier $saved.databaseOid 'CREATE VERIFIED INCIDENT BACKUP' 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Backup preparation failed.'}
  $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($result.state -cne 'fresh-incident-backup-verified' -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false) {throw 'Unexpected backup verification result.'}
  $verifiedSummary="Backup verified. $($result.tableCount) public tables matched. Billing remains paused."
  $script:verifiedReviewArchive=[string]$result.archive
  $script:verifiedReviewIncident=[string]$result.incidentDigest
  Set-ArsRecoveryRecommendation
  $status.Text=$verifiedSummary+[Environment]::NewLine+'Checking review status...';$status.Refresh()
  try {
   $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-offline-diagnostics.mjs') $context.root $saved.database $saved.systemIdentifier $saved.databaseOid 2>$null)
   $data=($raw -join [Environment]::NewLine)|ConvertFrom-Json
   $guidance=Get-ArsReviewGuidance $data
   if (-not $guidance -and -not (Test-ArsReviewSuggestion $data)) {$guidance='The incident changed. Keep the backup and contact support.'}
   if (-not $guidance) {
    $support=Get-ArsSupportSummary $data
    if ($support) {
     $guidance=$support
     Set-ArsSupportSummary $support
    }
   }
   if (-not $guidance) {
    $guidance='Prepare incident review using the suggested backup.'
    Set-ArsRecoveryRecommendation 'review'
   }
  } catch {$guidance='Review status unavailable. Keep the backup and run diagnostics.'}
  $status.Text=$guidance+[Environment]::NewLine+$verifiedSummary
 } catch {$status.Text='Fresh backup verification unavailable or failed. Existing backups and incident evidence retained. Contact RS Nextward support.'}
 finally {$form.Enabled=$true}
})
$continuationImport=New-Object Windows.Forms.Button
$continuationImport.Text='Import approval'
$continuationImport.SetBounds(462,578,212,36)
$form.Controls.Add($continuationImport)
$continuationImport.Add_Click({
 $form.Enabled=$false
 try {
  $context=Get-ArsRecoveryContext
  $root=$context.root;$saved=$context.saved
  $diagnosticStage='node-runtime'
  $node=(Resolve-ArsPlainNodeExecutable)
  $diagnosticStage='closure-status'
  $closureRaw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-closure-status.mjs') $root 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Recovery state unavailable.'}
  $closure=($closureRaw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($closure.state -cne 'cold-start-initialization-interrupted' -or $closure.startupAllowed -ne $false -or $closure.recoveryAllowed -ne $false) {
   $status.Text='An interrupted initialization review is not available for the current recovery state.'
   return
  }
  $picker=New-Object Windows.Forms.OpenFileDialog
  try {
   $picker.Filter='Signed recovery review (*.json)|*.json'
   $picker.CheckFileExists=$true;$picker.Multiselect=$false
   if ($picker.ShowDialog($form) -ne [Windows.Forms.DialogResult]::OK) {return}
   $chosen=[IO.Path]::GetFullPath($picker.FileName)
  } finally {$picker.Dispose()}
  if ([Windows.Forms.MessageBox]::Show('Verify the signed RS Nextward review against fresh protected database and backup observations? This saves review evidence, or performs a separately signed read-only hydration query rehearsal. It does not authorize billing, restart or restore.','Import interrupted recovery review','YesNo','Question') -ne 'Yes') {return}
  $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(([ordered]@{approvalPath=$chosen}|ConvertTo-Json -Compress)))
  $status.Text='Verifying signed review and fresh protected comparison. Keep this window open.';$status.Refresh()
  $raw=@($payload | & $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'VERIFY INTERRUPTED CONTINUATION REVIEW' 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Signed review unavailable.'}
  $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($null -ne $result.restartPreparation) {
   $p=$result.restartPreparation
   if ($result.incidentDigest -cne $closure.incidentDigest -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false -or $p.state -cne 'read-only-restart-handoff-prepared' -or $p.receiptRetained -ne $true -or $p.receiptDigest -cnotmatch '^[a-f0-9]{64}$' -or $p.schemaReplayAllowed -ne $false -or $p.processLaunched -ne $false -or $p.businessTrafficAllowed -ne $false -or $p.startupAllowed -ne $false -or $p.recoveryAllowed -ne $false) {throw 'Unexpected restart preparation result.'}
   $status.Text='Signed restart preparation retained. The original attempt and all committed stages are preserved. No POS process was launched. Billing remains locked pending verified operational handoff.'
   return
  }
  if ($null -ne $result.hydrationRehearsal) {
   $h=$result.hydrationRehearsal
   if ($result.incidentDigest -cne $closure.incidentDigest -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false -or $result.automaticReplayAllowed -ne $false -or $h.state -cne 'hydration-state-reconstruction-verified' -or $h.stateReconstructed -ne $true -or $h.queryCount -ne 18 -or $h.receiptRetained -ne $true -or $h.receiptDigest -cnotmatch '^[a-f0-9]{64}$' -or $h.applicationHydrated -ne $false -or $h.startupAllowed -ne $false -or $h.recoveryAllowed -ne $false -or $h.automaticReplayAllowed -ne $false) {throw 'Unexpected hydration rehearsal result.'}
   $status.Text='All 18 business-data loading queries and state reconstruction verified. Rehearsal receipt retained. No application was started or business data rewritten. Billing remains locked.'
   return
  }
  $verified=$result.continuationReview
  if ($result.incidentDigest -cne $closure.incidentDigest -or $result.startupAllowed -ne $false -or $result.recoveryAllowed -ne $false -or $result.automaticReplayAllowed -ne $false -or $result.liveRestorePerformed -ne $false -or $null -eq $verified -or $verified.state -cne 'interrupted-review-signature-matched' -or $verified.receiptRetained -ne $true -or $verified.receiptDigest -cnotmatch '^[a-f0-9]{64}$' -or $verified.startupAllowed -ne $false -or $verified.recoveryAllowed -ne $false -or $verified.automaticReplayAllowed -ne $false -or $verified.fullSchemaVerified -ne $false) {throw 'Unexpected signed review result.'}
  $status.Text='Signed review verified and retained. Selected integrity checks match. Full schema and recovery continuation verification remain required. Billing is still locked.'+[Environment]::NewLine+'Review reference: '+$verified.requestId
 } catch {$status.Text='Signed review could not be verified or retained. The support signing key may not be provisioned, the review may have expired, or recovery evidence may have changed. Billing remains locked. Contact RS Nextward support.'}
 finally {$form.Enabled=$true}
})
# Presentation only: the recommended control is an existing protected
# action, not a new workflow. Showing or moving it never executes it.
$advancedRecovery=New-Object Windows.Forms.CheckBox
$advancedRecovery.Text='Administrator tools (optional)'
$advancedRecovery.SetBounds(26,492,300,30)
$allTools=New-Object Windows.Forms.CheckBox
$allTools.Text='Show all support tools'
$allTools.SetBounds(334,492,330,30)
$allTools.Visible=$false
$form.Controls.Add($allTools)
$form.Controls.Add($advancedRecovery)
if ($FromBillingHold) {
 $otherTools=New-Object Windows.Forms.Button
 $otherTools.Text='Other tools'
 $otherTools.SetBounds(526,490,148,34)
 $otherTools.Add_Click({$form.Tag='maintenance-menu';$form.Close()})
 $form.Controls.Add($otherTools)
}
# Routes only to the separate registered verification bridge. Never infer
# an owner decision, grant normal startup or send credentials from this form.
$ownerReview=New-Object Windows.Forms.Button
$ownerReview.Text='Recover as owner'
$ownerReview.SetBounds(26,534,245,42)
$ownerReview.Visible=$false
$form.Controls.Add($ownerReview)
$ownerReview.Add_Click({
 if ($advancedRecovery.Checked -or -not $ownerReview.Visible -or -not $refresh.Enabled) {return}
 $ownerReview.Enabled=$false
 try {
  $bridge=Join-Path $PSScriptRoot 'open-windows-registered-maintenance.ps1'
  $info=New-Object Diagnostics.ProcessStartInfo
  $info.FileName=Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
  $info.Arguments='-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$bridge+'" -OwnerReview'
  $info.UseShellExecute=$false;$info.CreateNoWindow=$true
  foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_CHANNEL_FD','NODE_UNIQUE_ID','ARS_RUNTIME_ROOT')) {$info.EnvironmentVariables.Remove($key)}
  $child=[Diagnostics.Process]::Start($info)
  if (-not $child) {throw 'Review unavailable.'}
  $child.Dispose()
  $form.Close()
 } catch {$status.Text='Owner review could not open. Keep billing paused.'}
})
$recoveryActions=[ordered]@{activation=$activation;backupTest=$backupTest;freshBackup=$freshBackup;review=$review;verifyReview=$verifyReview;continuationImport=$continuationImport;approval=$approval;drain=$drain}
$recoveryActionBounds=@{}
foreach ($key in $recoveryActions.Keys) {$recoveryActionBounds[$key]=$recoveryActions[$key].Bounds}
$script:recommendedRecoveryAction=''
function Update-ArsRecoveryPresentation {
 $ownerReview.Visible=$false
 foreach ($key in $recoveryActions.Keys) {
  $button=$recoveryActions[$key]
  $button.Bounds=$recoveryActionBounds[$key]
  $button.Visible=$advancedRecovery.Checked -and $allTools.Checked
 }
 if ($advancedRecovery.Checked -and $script:recommendedRecoveryAction -and $recoveryActions.Contains($script:recommendedRecoveryAction)) {
  $button=$recoveryActions[$script:recommendedRecoveryAction]
  $button.SetBounds(179,450,365,36)
  $button.Visible=$true
 }
}
function Set-ArsRecoveryRecommendation([string]$Action='') {
 if ($Action -and -not $recoveryActions.Contains($Action)) {throw 'Unknown recovery action.'}
 $script:recommendedRecoveryAction=$Action
 Update-ArsRecoveryPresentation
}
# This summary is local, read-only and deliberately independent of approval.
# Only fixed labels are eligible for display or an explicit clipboard copy.
function Get-ArsSupportSummary($Data) {
 # A new incident may already have gaps that a backup and form cannot fix.
 # Distinguish it from a verified review. Never infer either from partial files.
 if ($Data.state -isnot [string] -or $Data.reviewEntry -isnot [string] -or
     $Data.startupAllowed -isnot [bool] -or $Data.startupAllowed -or
     $Data.recoveryAllowed -isnot [bool] -or $Data.recoveryAllowed -or
     $Data.reconciliation.consistentAcrossSections -isnot [bool] -or
     -not $Data.reconciliation.consistentAcrossSections) {return ''}
 foreach ($check in @('incidentRetained','databaseIdentityMatched','noDatabaseActivityObserved')) {
  if ($Data.checks.$check -isnot [bool] -or -not $Data.checks.$check) {return ''}
 }
 $first=$Data.reviewEntry -ceq 'new'
 if ($first) {
  if ($Data.state -cne 'preflight-blocked' -or $Data.reviewIncident -isnot [string] -or
      $Data.reviewIncident -cnotmatch '^[a-f0-9]{64}$') {return ''}
 } elseif ($Data.reviewEntry -cne 'retained' -or $Data.state -cne 'preflight-matched-review-required') {return ''}
 foreach ($check in @('evidenceIntegrityMatched','restoreReceiptMatched')) {
  if ($Data.checks.$check -isnot [bool] -or $Data.checks.$check -eq $first) {return ''}
 }
 $names=[ordered]@{business='Invoices and stock';financial='Cash and customer balances';inventory='Stock valuation';stockPayables='Stock and suppliers';partnerPayroll='Partner and payroll links';partner='Partner accounts';imports='Imports';payroll='Payroll'}
 $labels=@{
  'balance-difference'='compare ledger balances with original records'
  'posting-off'='ledger posting is off for a checked shop'
  'mapping-missing'='a ledger account link is missing'
  'mapping-invalid'='a ledger account link needs checking'
  'product-data'='check product quantities, units and costs'
  'valuation-difference'='compare the stock estimate with the ledger'
  'inventory-setup'='check the inventory account link and posting setup'
  'partner-link'='check partner links'
  'journal-entry'='compare journal entries with original records'
  'import-documents'='check obligations, allocations and settlements'
  salary='salary';advances='advances';epf='EPF';etf='ETF'
 }
 # The caller treats any nonempty summary as a hard stop. The verified
 # review profile still needs the normal human review and isolated receipt.
 if ($first -and ((Test-ArsCreditReviewProfile $Data) -or (Test-ArsSetupReviewProfile $Data))) {return ''}
 $rows=@();$empty=@();$missing=@()
 foreach ($key in $names.Keys) {
  $state=$Data.reconciliation.sections.$key
  if ($state -ceq 'no-coverage') {$empty+=$names[$key]}
  elseif ($state -ceq 'inactive-verified') {$rows+=($names[$key]+' - no activity found in checked tables.')}
  elseif ($state -ceq 'zero-balance-review') {$rows+='Customer balances are zero. Ledger posting is off.'}
  elseif ($state -ceq 'initial-stock-review') {$rows+='Compare starting stock and costs with the original records.'}
  elseif ($state -ceq 'credit-review') {$rows+='Compare the unpaid credit sale and customer balance with the receipt. No ledger posting was checked.'}
  elseif ($state -ceq 'stock-link-review') {$rows+='Compare the stock issue with the goods sold. Inventory valuation still needs review.'}
  elseif ($state -ceq 'review-required') {
   $hints=@($Data.reconciliation.reviewHints.$key)
   $explanation=@(foreach ($code in $labels.Keys | Sort-Object) {
    if ($hints -ccontains $code) {$labels[$code]}
   })
   if (-not $explanation.Count) {$explanation=@('compare with original records')}
   $rows+=($names[$key]+' - '+($explanation -join ', ')+'.')
  } elseif ($state -cnotin @('selected-checks-match','estimate-review')) {$missing+=$names[$key]}
 }
 if (-not $first -and $Data.unresolvedFindings) {
  $topics=[ordered]@{previousSession='Previous session';invoices='Invoices';payments='Payments';inventory='Stock';accounting='Accounting'}
  $open=@(foreach ($key in $topics.Keys) {if (@($Data.unresolvedFindings) -ccontains $key) {$topics[$key]}})
  if ($open.Count) {$rows=@('ARS-FINDINGS | Compare original records for '+($open -join ', ')+'.')+$rows}
 }
 if (-not ($rows.Count -or $empty.Count -or $missing.Count)) {return ''}
 if ($first) {
  $report=@('ARS-CHECKS | Billing paused. Ask support to check the items below before filling in a review. Keep all existing backups.')
 } else {
  $report=@('ARS-REVIEW | Billing paused. Keep the verified backup and existing review.')
 }
 if ($Data.heartbeatTimeoutObserved -is [bool] -and $Data.heartbeatTimeoutObserved) {$report+='A database check timed out. Check the last sale and payment before repeating either.'}
 if ($Data.heartbeatTimeoutObserved -is [bool] -and $Data.heartbeatTimeoutObserved -and $Data.idleBeforeTimeoutObserved -is [bool] -and $Data.idleBeforeTimeoutObserved) {
  $report+='ARS recorded an idle session before the pause. The last transaction still needs verification.'
 }
 if ($Data.idleExceptionReported -is [bool] -and $Data.idleExceptionReported) {
  $report+='An application error occurred while ARS recorded no active work. The session was stopped. Keep the verified backup and share this summary with support. Transaction outcomes still need verification.'
 }
 $recent=$Data.reconciliation.reviewHints.recentInvoice
 $invoiceLabels=@{
  'credit-linked'='One unpaid credit invoice links to its request, due date, customer balance and stock issue.'
  'empty'='No invoice was found in this snapshot.'
  'ambiguous'='Check the shop and receipt. The latest invoice cannot be identified reliably.'
  'manual'='Check the latest invoice manually. Only completed, fully paid cash or bank sales are compared.'
  'request-missing'='The latest invoice has no confirmed checkout request link.'
  'payment-missing'='No immediate payment entry was found for the latest invoice.'
  'payment-review'='Check the latest invoice for duplicate entries or a payment amount or account mismatch.'
  'linked'='The latest recorded invoice has a checkout link and one matching payment entry.'
  'unavailable'='The latest invoice could not be checked.'
 }
 if ($first -and $recent -is [string] -and $recent -ceq 'packed-credit-compared' -and
     $Data.reconciliation.allSectionsAvailable -is [bool] -and $Data.reconciliation.allSectionsAvailable -and
     $Data.reconciliation.sections.financial -ceq 'review-required' -and
     $Data.reconciliation.sections.inventory -ceq 'review-required' -and -not $Data.unresolvedFindings) {
  $report+='The current public tables match the verified incident backup record. Keep that backup.'
  $report+='Unpaid invoices match checkout requests, due dates, customer balances and stock issues after converting packs to pieces.'
  $report+='Confirm the sale and absence of payment against original records. Ledger posting and stock value remain unverified. Billing stays paused.'
 } elseif ($recent -is [string] -and $invoiceLabels.Keys -ccontains $recent) {
  $report+=$invoiceLabels[$recent]
  $report+='The last attempt may be different. Check the receipt and cash or bank record before retrying.'
 }
 $report+=$rows
 if ($empty.Count) {$report+=('No records available for comparison in '+($empty -join ', ')+'. Ask the administrator to confirm which areas were used.')}
 if ($missing.Count) {$report+=('Checks unavailable for '+($missing -join ', ')+'.')}
 $report+='Setup gaps alone do not prove a balance difference. Do not change records to pass these checks.'
 return ($report -join [Environment]::NewLine)
}
$script:supportSummary=''
$copySummary=New-Object Windows.Forms.Button
$copySummary.SetBounds(179,450,365,36)
$copySummary.Visible=$false
$copySummary.AccessibleDescription='Copies a summary for your administrator. Nothing is sent automatically.'
$copySummary.BackColor=[Drawing.Color]::FromArgb(24,64,106)
$copySummary.ForeColor=[Drawing.Color]::White
$copySummary.UseVisualStyleBackColor=$false
$form.Controls.Add($copySummary)
function Set-ArsSupportSummary([string]$Summary='') {
 $script:supportSummary=$Summary
 $copySummary.Text='Copy support summary'
 $copySummary.Visible=([bool]$Summary -and -not $script:recommendedRecoveryAction -and -not $allTools.Checked)
}
$copySummary.Add_Click({
 if (-not $script:supportSummary) {return}
 try {
  [Windows.Forms.Clipboard]::SetText($script:supportSummary)
  $copySummary.Text='Copied - nothing sent automatically'
  if (-not $advancedRecovery.Checked) {
   $sub.Text='Paste the summary into a message to your administrator.'
   $status.Text=$script:cashierMessage.Replace('Select Copy support summary and share it with your administrator.','Summary copied. Nothing has been sent automatically.')
  }
 } catch {
  $copySummary.Text='Clipboard busy - click to retry'
  if (-not $advancedRecovery.Checked) {
   $sub.Text='Could not copy. Read the support code below to your administrator.'
   $status.Text=$script:cashierMessage
  }
 }
})
function Get-ArsRetainedStep($Data,$Details) {
 $stop='ARS-CHECK | The review could not be confirmed. Keep all files and contact support.'
 if ($Data.reviewIncident -isnot [string] -or $Data.reviewIncident -cnotmatch '^[a-f0-9]{64}$' -or
     $Details.reviewIncident -isnot [string] -or $Data.reviewIncident -cne $Details.reviewIncident -or
     $Details.progress -isnot [string] -or $Details.startupAllowed -isnot [bool] -or $Details.startupAllowed -or
     $Details.recoveryAllowed -isnot [bool] -or $Details.recoveryAllowed) {return $stop}
 if ($Details.state -ceq 'approval-preflight-matched') {
  if ($Details.progress -ceq 'credit-observation-only') {
   if ($Data.reviewEntry -ceq 'retained' -and $Data.checks.evidenceIntegrityMatched -eq $true -and
       $Data.checks.restoreReceiptMatched -eq $true -and $Data.checks.noDatabaseActivityObserved -eq $true -and
       $Data.checks.databaseIdentityMatched -eq $true -and $Data.checks.incidentRetained -eq $true -and
       (Test-ArsCreditReviewProfile $Data)) {return 'credit-observation'}
   return $stop
  }
  if ($Details.progress -ceq 'setup-observation-only') {
   if ($Data.state -ceq 'preflight-matched-review-required' -and $Data.reviewEntry -ceq 'retained' -and $Data.checks.evidenceIntegrityMatched -eq $true -and
       $Data.checks.restoreReceiptMatched -eq $true -and $Data.checks.noDatabaseActivityObserved -eq $true -and
       $Data.checks.databaseIdentityMatched -eq $true -and $Data.checks.incidentRetained -eq $true -and
       (Test-ArsSetupReviewProfile $Data)) {return 'setup-observation'}
   return $stop
  }
  if ($Details.progress -ceq 'review-only') {return 'approval'}
  if ($Details.progress -ceq 'closure-disabled') {return 'ARS-HOLD | Checks match. This version cannot reopen billing for a saved incident. Keep the backup and contact support. No new form is needed.'}
  return $stop
 }
 if ($Details.state -cne 'approval-preflight-blocked') {return $stop}
 switch -CaseSensitive ($Details.progress) {
  'resume-receipt' {return 'Verify the existing backup in isolation. No new form is needed.'}
  'resume-request' {return 'Continue the saved review. The backup check passed. The review request is missing.'}
  'resume-snapshot' {return 'Continue the saved review. The request is on file. The comparison still needs to be saved.'}
  'receipt-conflict' {return 'ARS-RECEIPT | The restore check could not be confirmed. Keep all backups and contact support.'}
  'request-conflict' {return 'ARS-REQUEST | The saved request could not be confirmed. Keep the original review and contact support.'}
  'snapshot-conflict' {return 'ARS-SNAPSHOT | The saved comparison could not be verified. Keep the original files and contact support.'}
  'legacy-credit-comparison' {
   if ($Data.reviewEntry -cne 'retained' -or !(Test-ArsCreditReviewProfile $Data)) {return $stop}
   return 'ARS-CHANGED | The saved review has five unresolved sections. Current credit checks classify them differently. This does not prove the records changed. Keep the saved review and backup for independent comparison. Billing stays paused.'
  }
  'snapshot-changed' {return 'ARS-CHANGED | The saved and current check results differ. Ask support to compare them. Do not repeat the backup or form.'}
  'operator-review' {
   if ($Details.followup.status -ceq 'recorded' -and $Details.followup.comparison -ceq 'pending') {return 'ARS-FINDINGS | Follow-up on file. Use Administrator / support review to compare the isolated backup. Billing stays paused.'}
   if ($Details.followup.status -ceq 'recorded' -and $Details.followup.comparison -ceq 'on-file') {return 'ARS-FINDINGS | Follow-up and comparison on file. Do not repeat them. Contact support. Billing stays paused.'}
   if ($Details.followup.status -ceq 'recorded') {return 'ARS-FINDINGS | Follow-up on file. Keep the original records. Support review is still required.'}
   if (Get-ArsFollowupTopics $Details) {return 'ARS-FINDINGS | Two administrators can record a follow-up under Show all support tools, Administrator / support review. Billing stays paused.'}
   return 'ARS-FINDINGS | A saved answer reports a difference or an incomplete check. Ask support to compare the original records. Keep the existing form and backup.'}
  'checks-open' {return 'ARS-REVIEW | Ask support to review the outstanding checks. No new form or backup is needed.'}
  default {return $stop}
 }
}
function Get-ArsCashierHandoff([string]$Message) {
 # Only fixed labels are safe to copy if the detailed report is unavailable.
 $code='ARS-CHECK'
 if ($Message -cmatch '(?m)^Support code (ARS-(?:CHECKS|CHECK|STATUS|SESSION|IDENTITY|EVIDENCE|REVIEW|FINDINGS))\r?$') {
  $code=$Matches[1]
 }
 return ($code+' | Billing paused. Check the previous session and last sale or payment. Do not repeat it, reinstall or restore.')
}
function Test-ArsCheckInApp($Data) {
 return ($Data.state -is [string] -and $Data.state -ceq 'no-incident-record' -and
     $Data.startupAllowed -is [bool] -and -not $Data.startupAllowed -and
     $Data.recoveryAllowed -is [bool] -and -not $Data.recoveryAllowed)
}
function Get-ArsCashierSummary($Data) {
 # Only fixed text is shown. No database identifiers or customer records.
 $code='CHECK'
 if (Test-ArsCheckInApp $Data) {
  return "Close this window and check billing status in ARS.

No incident file was found. This check cannot unlock billing.
If billing stays paused, share this code with your administrator.

Support code ARS-STATUS
Do not repeat an unconfirmed sale or payment. Do not reinstall or restore a backup."
 }
 elseif ($Data.state -is [string] -and $Data.state -cin @('preflight-matched-review-required','preflight-blocked')) {
  if ($Data.checks.databaseIdentityMatched -isnot [bool] -or -not $Data.checks.databaseIdentityMatched) {$code='IDENTITY'}
  elseif ($Data.checks.noDatabaseActivityObserved -isnot [bool] -or -not $Data.checks.noDatabaseActivityObserved) {$code='SESSION'}
  elseif ($Data.checks.evidenceIntegrityMatched -isnot [bool] -or -not $Data.checks.evidenceIntegrityMatched -or $Data.checks.restoreReceiptMatched -isnot [bool] -or -not $Data.checks.restoreReceiptMatched) {$code='EVIDENCE'}
  else {$code='REVIEW'}
 }
 $help=switch ($code) {
  'SESSION' {'Another database session may still be open. Keep ARS open. Do not force it to close.'}
  'IDENTITY' {'The database could not be identified. Keep the existing installation and backups.'}
  'EVIDENCE' {'The recovery records could not be verified. Keep the existing backup.'}
  'REVIEW' {'The backup check passed. An administrator needs to check the records.'}
  default {'The billing check could not finish. Keep the existing installation and backups.'}
 }
 if ($code -ceq 'EVIDENCE' -and $Data.reviewEntry -ceq 'new' -and (Get-ArsSupportSummary $Data)) {
  $code='CHECKS'
  $help='Some records need a separate check. No form is needed now.'
  if ($Data.reconciliation.reviewHints.recentInvoice -ceq 'packed-credit-compared' -and
      $Data.heartbeatTimeoutObserved -is [bool] -and $Data.heartbeatTimeoutObserved) {
   $help='The last task is uncertain. An independent reviewer must compare sales, payments, stock and the backup. This version cannot reopen billing for this incident.'
  }
 }
 if ($code -ceq 'EVIDENCE' -and $Data.reviewEntry -ceq 'new' -and (Test-ArsSetupReviewProfile $Data) -and
     $Data.checks.incidentRetained -eq $true -and $Data.checks.evidenceIntegrityMatched -eq $false -and
     $Data.checks.restoreReceiptMatched -eq $false -and -not (Get-ArsReviewGuidance $Data)) {
  $help='No sales or payments were found in the checked records. Ask your administrator to verify the backup, customers and starting stock.'
 }
 if ($code -ceq 'REVIEW' -and $Data.reviewEntry -ceq 'retained') {
  $help='Your review is on file. Keep the backup. No new form or backup is needed.'
 }
 if ($code -ceq 'REVIEW' -and $Data.reviewEntry -ceq 'retained' -and $Data.unresolvedFindings) {
  $code='FINDINGS'
  $help='Your saved review has an open question. Ask your administrator to check the original records. Keep the existing backup and form.'
 }
 if ($Data.heartbeatTimeoutObserved -is [bool] -and $Data.heartbeatTimeoutObserved) {
  if ($Data.idleBeforeTimeoutObserved -is [bool] -and $Data.idleBeforeTimeoutObserved) {
   $help='ARS recorded an idle session before the pause. The last transaction still needs verification.'+[Environment]::NewLine+$help
  }
  $help='A database check took too long.'+[Environment]::NewLine+$help
 }
 if ($code -ceq 'CHECKS' -and $Data.idleExceptionReported -is [bool] -and $Data.idleExceptionReported) {
  $help='ARS recorded an application error while idle. No work was active at that instant. An administrator must verify the previous session before billing can resume.'
 }
 # Use CRLF so the native multiline text box keeps sentence boundaries.
 return (@(
  'Billing is paused.'
  $help
  ''
  'Select Copy support summary and share it with your administrator.'
  'If already shared, no further action is needed here.'
  ''
  "Support code ARS-$code"
  'Do not repeat an unconfirmed sale or payment. Do not reinstall or restore a backup.'
 ) -join [Environment]::NewLine)
}
$script:cashierMessage=$status.Text
$allTools.Add_CheckedChanged({Set-ArsSupportSummary;Update-ArsRecoveryPresentation})
$advancedRecovery.Add_CheckedChanged({
 $retryShop.Visible=$false
 $refresh.Visible=$true
 Set-ArsSupportSummary
 $allTools.Checked=$false
 $allTools.Visible=$advancedRecovery.Checked
 if ($FromBillingHold) {$otherTools.Visible=-not $advancedRecovery.Checked}
 Set-ArsRecoveryRecommendation
 if ($advancedRecovery.Checked) {
  $script:cashierMessage='Select Check again for the current billing status.'
  $sub.Text='Administrator review'
  $notice.Text='Normal billing remains blocked until all required recovery checks pass.'
  $refresh.Text='Run diagnostics'
  $status.Text='Select Run diagnostics. When a next step is available, its button will appear beside Run diagnostics.'
 } else {
  $refresh.Text='Check again'
  $sub.Text='ARS Distributors  |  Billing safety check'
  $notice.Text='Do not repeat an unconfirmed sale or payment.'
  $status.Text=$script:cashierMessage
 }
})
# Never keep recommending a completed or cancelled action. Each success
# handler may publish its next verified presentation; diagnostics can be rerun.
foreach ($button in $recoveryActions.Values) {
 $button.Add_Click({param($sender,$eventArgs) $status.SelectionStart=0;$status.ScrollToCaret()})
}
Set-ArsRecoveryRecommendation
$refresh.Add_Click({
 $retryShop.Visible=$false
 Set-ArsSupportSummary
 Set-ArsRecoveryRecommendation
 $refresh.Enabled=$false
 $cashierMode=-not $advancedRecovery.Checked
 $checkInApp=$false
 if ($cashierMode) {
  $sub.Text='ARS Distributors  |  Billing safety check'
  $notice.Text='Checking only. No records will be changed.'
 }
 $advancedRecovery.Enabled=$false
 $diagnosticStage='runtime-or-database-binding'
 $status.Text='Checking billing. Please wait...'
 $status.Refresh()
 try {
  $context=Get-ArsRecoveryContext
  $root=$context.root
  $saved=$context.saved
  $node=(Resolve-ArsPlainNodeExecutable)
  $closureRaw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-closure-status.mjs') $root 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Recovery closure status unavailable.'}
  $closure=($closureRaw -join [Environment]::NewLine)|ConvertFrom-Json
  if ($closure.startupAllowed -ne $false -or $closure.recoveryAllowed -ne $false) {throw 'Unexpected closure status.'}
  # Cashier checks stop before any interactive approval, activation or repair.
  if ($cashierMode) {
   if ($closure.state -cne 'no-closure-hold') {
    $status.Text=Get-ArsCashierSummary $null
    return
   }
   $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-offline-diagnostics.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 2>$null)
   $data=($raw -join [Environment]::NewLine) | ConvertFrom-Json
   if ($data.startupAllowed -ne $false -or $data.recoveryAllowed -ne $false) {throw 'Unexpected diagnostic output.'}
   Set-ArsSupportSummary (Get-ArsSupportSummary $data)
   $checkInApp=Test-ArsCheckInApp $data
   $status.Text=Get-ArsCashierSummary $data
   return
  }
  if ($closure.state -cne 'no-closure-hold') {
   if ($closure.state -ceq 'idle-publication-unsettled') {
    $status.Text='Database recovery was interrupted before its final verification. Billing is protected. Keep the existing database and recovery records. Contact RS Nextward support for the retained recovery evidence review. Repeating shutdown, reinstalling or restoring a backup will not complete this verification.'
   } elseif ($closure.state -in @('cold-start-awaiting-acknowledgement','cold-start-acknowledgement-retained')) {
    $status.Text='Recovery initialization is recorded. Billing remains blocked until the exact running POS is verified. Do not launch a second instance.'
    if ($closure.resumeAvailable -eq $true -and [Windows.Forms.MessageBox]::Show('Verify the existing running POS and finish the recovery acknowledgement? No new process will be launched.','Complete recovery','YesNo','Question') -eq 'Yes') {
     $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'COMPLETE VERIFIED RESTART ACKNOWLEDGEMENT' 2>$null)
     if ($LASTEXITCODE -ne 0) {throw 'Recovery acknowledgement unavailable.'}
     $completed=($raw -join [Environment]::NewLine)|ConvertFrom-Json
     $status.Text=Get-ArsRestartMessage $completed
    }
   } elseif ($closure.state -ceq 'interrupted-readiness-launch-prepared') {
    $status.Text='A signed readiness-only launch is prepared. Billing remains locked.'
    if ($closure.launchAvailable -eq $true -and $closure.preparationDigest -cmatch '^[a-f0-9]{64}$' -and [Windows.Forms.MessageBox]::Show('Start the verified POS in readiness-only mode? Completed schema operations will not be repeated and billing will remain locked.','Start protected recovery','YesNo','Question') -eq 'Yes') {
     $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(([ordered]@{preparationDigest=$closure.preparationDigest}|ConvertTo-Json -Compress)))
     $status.Text='Verifying retained approval and starting protected readiness-only POS. Do not start another instance.';$status.Refresh()
     $raw=@($payload | & $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'LAUNCH VERIFIED READINESS ONLY' 2>$null)
     if ($LASTEXITCODE -ne 0) {throw 'Protected launch unavailable or interrupted. Do not retry before support verifies the current process.'}
     $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
     if ($result.state -cne 'interrupted-readiness-observed' -or $result.incidentDigest -cne $closure.incidentDigest -or $result.preparationDigest -cne $closure.preparationDigest -or $result.receiptRetained -ne $true -or $result.businessBaselineMatched -ne $true -or $result.expandedCatalogMatched -ne $true -or $result.independentCatalogMatched -ne $true -or $result.uploadsMatched -ne $true -or $result.businessTrafficAllowed -ne $false -or $result.operationalReady -ne $false) {throw 'Unexpected protected launch result.'}
     $status.Text='Protected POS started and reviewed database evidence independently verified. Billing remains locked pending operational authorization.'
    }
   } elseif ($closure.state -ceq 'interrupted-readiness-observation-required') {
    $status.Text='A readiness-only process has been recorded. Billing remains locked. Do not start another instance.'
    if ($closure.observationAvailable -eq $true -and [Windows.Forms.MessageBox]::Show('Independently verify the existing readiness-only process and its original database receipts? No restart or billing activation will occur.','Verify recovery process','YesNo','Question') -eq 'Yes') {
     $observedRaw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'OBSERVE INTERRUPTED READINESS ONLY' 2>$null)
     if ($LASTEXITCODE -ne 0) {throw 'Readiness-only observation unavailable.'}
     $observed=($observedRaw -join [Environment]::NewLine)|ConvertFrom-Json
     if ($observed.state -cne 'interrupted-readiness-observed' -or $observed.incidentDigest -cne $closure.incidentDigest -or $observed.pid -ne $closure.processId -or $observed.receiptRetained -ne $true -or $observed.receiptDigest -cnotmatch '^[a-f0-9]{64}$' -or $observed.businessBaselineMatched -ne $true -or $observed.expandedCatalogMatched -ne $true -or $observed.independentCatalogMatched -ne $true -or $observed.uploadsMatched -ne $true -or $observed.operationalReady -ne $false -or $observed.businessTrafficAllowed -ne $false -or $observed.startupAllowed -ne $false -or $observed.recoveryAllowed -ne $false) {throw 'Unexpected readiness-only observation.'}
     $status.Text='Readiness-only process and database receipts independently verified. Evidence retained. Billing remains locked pending operational authorization.'
     if ($closure.operationalReleaseAvailable -eq $true) {
      $choice=[Windows.Forms.MessageBox]::Show('Do you already have a signed operational release approval from RS Nextward? Choose Yes to import it, No to export a new request, or Cancel to leave billing locked.','Operational recovery authorization','YesNoCancel','Question')
      if ($choice -eq 'No') {
       $requestRaw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'EXPORT OPERATIONAL RELEASE REQUEST' 2>$null)
       if ($LASTEXITCODE -ne 0) {throw 'Operational release request unavailable.'}
       $request=($requestRaw -join [Environment]::NewLine)|ConvertFrom-Json
       if ($request.state -cne 'operational-request-retained' -or $request.incidentDigest -cne $closure.incidentDigest -or $request.requestId -cnotmatch '^[a-f0-9-]{36}$' -or $request.requestDigest -cnotmatch '^[a-f0-9]{64}$' -or $request.businessTrafficAllowed -ne $false -or $request.startupAllowed -ne $false -or $request.recoveryAllowed -ne $false) {throw 'Unexpected operational request.'}
       $sourcePath=Join-Path (Join-Path (Join-Path $root 'writer-loss-closed') $closure.incidentDigest) 'interrupted-operational-request.json'
       if ($sourcePath -ine $request.file) {throw 'Unexpected retained operational request path.'}
       $picker=New-Object Windows.Forms.SaveFileDialog
       try {
        $picker.Filter='Operational release request (*.json)|*.json'
        $picker.FileName='ARS-operational-'+$request.requestId+'.json'
        $picker.OverwritePrompt=$true
        if ($picker.ShowDialog($form) -eq [Windows.Forms.DialogResult]::OK) {
         [IO.File]::Copy($sourcePath,$picker.FileName,$false)
         $status.Text='Operational release request exported. Send it to RS Nextward support. Billing remains locked.'
        }
       } finally {$picker.Dispose()}
      } elseif ($choice -eq 'Yes') {
       $picker=New-Object Windows.Forms.OpenFileDialog
       try {
        $picker.Filter='Signed operational release (*.json)|*.json'
        $picker.CheckFileExists=$true;$picker.Multiselect=$false
        if ($picker.ShowDialog($form) -ne [Windows.Forms.DialogResult]::OK) {return}
        $approvalPath=[IO.Path]::GetFullPath($picker.FileName)
       } finally {$picker.Dispose()}
       if ([Windows.Forms.MessageBox]::Show('Verify the signed approval and fresh database evidence before releasing billing for this exact recovered POS session? No database restore or initialization replay will occur.','Activate verified POS','YesNo','Question') -ne 'Yes') {return}
       $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(([ordered]@{approvalPath=$approvalPath}|ConvertTo-Json -Compress)))
       $status.Text='Verifying final operational release. Do not open another POS window or retry while verification is in progress.';$status.Refresh()
       $activatedRaw=@($payload | & $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'ACTIVATE VERIFIED OPERATIONAL RECOVERY' 2>$null)
       if ($LASTEXITCODE -ne 0) {throw 'Operational activation could not be confirmed. Do not retry automatically; contact RS Nextward support.'}
       $activated=($activatedRaw -join [Environment]::NewLine)|ConvertFrom-Json
       if ($activated.state -cne 'interrupted-operational-release-verified' -or $activated.incidentDigest -cne $closure.incidentDigest -or $activated.processId -ne $closure.processId -or $activated.receiptDigest -cnotmatch '^[a-f0-9]{64}$' -or $activated.operationalReady -ne $true -or $activated.businessTrafficAllowed -ne $true -or $activated.schemaReplayAllowed -ne $false -or $activated.liveRestorePerformed -ne $false) {throw 'Unexpected operational activation result. Contact support before retrying.'}
       $status.Text='Verified operational recovery complete. Close this Recovery Center and open the ARS POS shortcut. The existing POS is ready for billing.'
      }
     }
    }
   } elseif ($closure.state -ceq 'interrupted-readiness-attempt-incomplete') {
    $status.Text='The readiness-only attempt did not retain completed initialization evidence. Do not launch another process. Contact RS Nextward support.'
   } elseif ($closure.state -ceq 'cold-start-initialization-interrupted') {
    $status.Text='Database initialization was interrupted. Billing remains locked. Do not restart or restore the database.'
    if ($closure.progressKnown -eq $true -and $closure.totalStages -eq 21 -and $closure.recordedStages -ge 0 -and $closure.recordedStages -le 21) {
     $status.Text+=[Environment]::NewLine+"Recorded initialization checkpoints: $($closure.recordedStages) of 21."
    } else {$status.Text+=[Environment]::NewLine+'Initialization checkpoint history is unavailable.'}
    $status.Text+=[Environment]::NewLine+'The last unrecorded operation may have committed. Keep all evidence and contact RS Nextward support for verification.'
    if ($closure.stageIntentKnown -eq $true) {
     if ($null -eq $closure.pendingStage) {$status.Text+=[Environment]::NewLine+'No incomplete stage start record was found. This is not restart authorization.'}
     elseif ($closure.pendingStage -ge 1 -and $closure.pendingStage -le 21) {$status.Text+=[Environment]::NewLine+"Stage $($closure.pendingStage) may have started without a completion record."}
     else {throw 'Invalid stage intent state.'}
    }
    if ($closure.incidentDigest -cmatch '^[a-f0-9]{64}$') {$status.Text+=[Environment]::NewLine+'Support reference: '+$closure.incidentDigest}
    if ([Windows.Forms.MessageBox]::Show('Compare current database contents with an isolated restore of the retained backup? If selected checks match, a local support review request will be saved. No live restore or restart will occur.','Compare interrupted preparation','YesNo','Question') -eq 'Yes') {
     $status.Text+=[Environment]::NewLine+'Verifying the isolated backup and protected live data...';$status.Refresh()
     $comparisonRaw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'COMPARE INTERRUPTED INITIALIZATION' 2>$null)
     if ($LASTEXITCODE -ne 0) {$status.Text+=[Environment]::NewLine+'Comparison unavailable. The previous POS must be fully stopped and its retained evidence verified. Contact support.'}
     else {
      $comparison=($comparisonRaw -join [Environment]::NewLine)|ConvertFrom-Json
      if ($comparison.incidentDigest -cne $closure.incidentDigest -or $comparison.startupAllowed -ne $false -or $comparison.recoveryAllowed -ne $false -or $comparison.automaticReplayAllowed -ne $false -or $comparison.liveRestorePerformed -ne $false -or $comparison.schemaAndSequencesVerified -ne $false) {throw 'Unexpected comparison result.'}
      if ($comparison.state -ceq 'interrupted-public-table-contents-match' -and $comparison.tableContentsMatched -eq $true) {$status.Text+=[Environment]::NewLine+'Reviewed public table contents match.'}
      elseif ($comparison.state -ceq 'interrupted-public-table-contents-differ' -and $comparison.tableContentsMatched -eq $false) {$status.Text+=[Environment]::NewLine+'Public table contents differ. Independent reconciliation is required.'}
      else {throw 'Invalid comparison result.'}
      if ($comparison.schemaReceipts.state -ceq 'observed' -and $comparison.schemaReceipts.committedStages -ge 0 -and $comparison.schemaReceipts.totalStages -in @(20,21) -and $comparison.schemaReceipts.committedStages -le $comparison.schemaReceipts.totalStages -and $comparison.schemaReceipts.automaticReplayAllowed -eq $false) {
       $status.Text+=[Environment]::NewLine+"Database-side initialization commit receipts: $($comparison.schemaReceipts.committedStages) of $($comparison.schemaReceipts.totalStages)."
       if ($comparison.schemaReceipts.pendingCommitObserved -eq $true) {$status.Text+=[Environment]::NewLine+'The unfinished filesystem checkpoint has a matching database commit receipt. Do not replay it.'}
      } elseif ($comparison.schemaReceipts.state -ceq 'legacy-unavailable') {$status.Text+=[Environment]::NewLine+'Database-side commit receipts are unavailable for this older attempt.'}
      else {throw 'Unexpected database receipt evidence.'}
      if ($comparison.continuationPlan.startupAllowed -ne $false -or $comparison.continuationPlan.recoveryAllowed -ne $false -or $comparison.continuationPlan.automaticReplayAllowed -ne $false -or $comparison.continuationPlan.fullSchemaVerified -ne $false) {throw 'Unexpected continuation plan.'}
      switch -CaseSensitive ($comparison.continuationPlan.state) {
       'legacy-evidence-unavailable' {$status.Text+=[Environment]::NewLine+'Older journal: independent support investigation required.'}
       'unresolved-stage-effects' {$status.Text+=[Environment]::NewLine+'Unfinished stage has no matching commit receipt. Do not repeat it. Support must reconcile possible side effects.'}
       'all-transactions-committed-rehydrate-review' {$status.Text+=[Environment]::NewLine+'All 21 transactions have receipts. A separately verified read-only hydration and restart plan is required.'}
       'committed-stage-checkpoint-review' {$status.Text+=[Environment]::NewLine+'A committed stage is missing its filesystem completion. Preserve it; support must verify the checkpoint.'}
       'initialization-not-entered-review' {$status.Text+=[Environment]::NewLine+'No stage intent or receipt recorded. A new-attempt safety review is required.'}
       'recorded-boundary-review' {$status.Text+=[Environment]::NewLine+'Recorded stage boundary found. Support must verify the remaining operations.'}
       default {throw 'Unknown continuation observation.'}
      }
      switch -CaseSensitive ($comparison.independentCatalogState) {
       'matched' {$status.Text+=[Environment]::NewLine+'Portable schema definitions and sequence values match the isolated backup.'}
       'different' {$status.Text+=[Environment]::NewLine+'Isolated backup schema or sequence values differ. Recovery remains blocked.'}
       default {throw 'Independent schema comparison unavailable.'}
      }
      switch -CaseSensitive ($comparison.selectedCatalogState) {
       'matched' {$status.Text+=[Environment]::NewLine+'Selected schema definitions and sequence values match the pre-initialization baseline.'}
       'different' {$status.Text+=[Environment]::NewLine+'Selected schema definitions or sequence values differ. Support review required.'}
       'baseline-unavailable' {$status.Text+=[Environment]::NewLine+'No retained schema and sequence baseline is available for this incident.'}
       default {throw 'Unexpected catalog comparison result.'}
      }
      if ($comparison.restoredBaselineMatched -ne $true -or $comparison.backupUploadArchiveChecked -ne $true -or $comparison.backupLiveUploadsMatched -isnot [bool] -or $comparison.liveRestoredTablesMatched -ne $comparison.tableContentsMatched) {throw 'Unexpected isolated comparison result.'}
      $status.Text+=[Environment]::NewLine+'Isolated backup restore matches the retained reviewed tables.'
      if ($comparison.backupLiveUploadsMatched -eq $true) {$status.Text+=[Environment]::NewLine+'Archived and live uploaded-file contents match.'}
      else {$status.Text+=[Environment]::NewLine+'Archived and live uploaded-file contents differ. Support review required.'}
      switch -CaseSensitive ($comparison.backupBaselineUploadsState) {
       'matched' {$status.Text+=[Environment]::NewLine+'Archived uploads match the pre-initialization inventory.'}
       'different' {$status.Text+=[Environment]::NewLine+'Archived uploads differ from the pre-initialization inventory.'}
       'baseline-unavailable' {$status.Text+=[Environment]::NewLine+'Archived uploads have no retained pre-initialization inventory to compare.'}
       default {throw 'Unexpected archived upload comparison result.'}
      }
      switch -CaseSensitive ($comparison.uploadsState) {
       'matched' {$status.Text+=[Environment]::NewLine+'Live uploaded files match the pre-initialization inventory.'}
       'different' {$status.Text+=[Environment]::NewLine+'Uploaded file inventory differs. Support review required.'}
       'baseline-unavailable' {$status.Text+=[Environment]::NewLine+'No retained uploaded-file baseline is available for this incident.'}
       default {throw 'Unexpected upload comparison result.'}
      }
      if ($null -ne $comparison.continuationRequest) {
       if ($comparison.continuationRequest.requestId -cnotmatch '^[a-f0-9-]{36}$' -or $comparison.continuationRequest.requestDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Unexpected continuation request.'}
       $status.Text+=[Environment]::NewLine+'Selected checks match. A support review request was retained.'
       $status.Text+=[Environment]::NewLine+'Request ID: '+$comparison.continuationRequest.requestId
       $picker=New-Object Windows.Forms.SaveFileDialog
       try {
        $picker.Filter='Recovery review request (*.json)|*.json'
        $picker.FileName='ARS-continuation-'+$comparison.continuationRequest.requestId+'.json'
        $picker.OverwritePrompt=$true
        if ($picker.ShowDialog($form) -eq [Windows.Forms.DialogResult]::OK) {
         $sourcePath=Join-Path (Join-Path (Join-Path $root 'writer-loss-closed') $closure.incidentDigest) ('continuation-request-'+$comparison.continuationRequest.requestId+'.json')
         if ($sourcePath -ine $comparison.continuationRequest.file) {throw 'Unexpected retained request path.'}
         # Create a new export only; never replace a retained or existing file.
         [IO.File]::Copy($sourcePath,$picker.FileName,$false)
         $status.Text+=[Environment]::NewLine+'Review request exported. Send it to RS Nextward support.'
        }
       } finally {$picker.Dispose()}
      }
      $status.Text+=[Environment]::NewLine+'Full schema verification remains outstanding. Billing remains locked; no restart or restore was performed.'
     }
    }
   } elseif ($closure.state -ceq 'cold-start-not-attempted') {
    $status.Text='Recovery startup has not started. Billing remains protected. Contact RS Nextward support to verify the next step. Do not start another POS or restore the database.'
   } elseif ($closure.state -ceq 'cold-start-invalid') {
    $status.Text='Recovery information could not be verified. Billing remains protected. Retain all recovery files and contact RS Nextward support. Do not reinstall or restore the database.'
   } elseif ($closure.state -in @('restart-pending-review','restart-acknowledgement-interrupted','restart-pending-invalid')) {
    $status.Text='A previous recovery restart was interrupted or cannot be verified. Do not launch another POS or delete recovery records. Contact RS Nextward support. Business data has not been restored.'
   } elseif ($closure.state -ceq 'closure-archive-matched') {
    $status.Text='Recovery archive integrity matched. Startup is still locked pending independent restart authorization. Contact RS Nextward support.'
   } else {
    $status.Text='Interrupted or invalid recovery closure. All retained evidence must be reviewed. Do not restart, delete files or restore the live database. Contact RS Nextward support.'
   }
   return
  }
  $diagnosticStage='offline-preflight'
  $raw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-offline-diagnostics.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 2>$null)
  $data=($raw -join [Environment]::NewLine) | ConvertFrom-Json
  if ($data.startupAllowed -ne $false -or $data.recoveryAllowed -ne $false) { throw 'Unexpected diagnostic output.' }
  if ($data.state -eq 'no-incident-record') { $status.Text='No writer-loss incident was found. This does not authorize startup.'; return }
  if ($data.state -notin @('preflight-matched-review-required','preflight-blocked')) { throw 'Diagnostics unavailable.' }
  $labels=[ordered]@{incidentRetained='Incident evidence retained';evidenceIntegrityMatched='Evidence integrity';restoreReceiptMatched='Isolated restore receipt';databaseIdentityMatched='Database identity';noDatabaseActivityObserved='Outstanding database activity check'}
  $lines=@()
  if ($data.heartbeatTimeoutObserved -is [bool] -and $data.heartbeatTimeoutObserved) {
   $lines+='A database check timed out. Check the last sale and payment against the original records before repeating either.'
  }
  # This optional observation does not authorize recovery or restart.
  try {
   $observationRaw=@(& $node (Join-Path $PSScriptRoot 'show-writer-loss-activity.mjs') $root 2>$null)
   if ($LASTEXITCODE -eq 0) {
    $observation=($observationRaw -join [Environment]::NewLine)|ConvertFrom-Json
    if (($data.heartbeatTimeoutObserved -is [bool] -and $data.heartbeatTimeoutObserved -and $data.idleBeforeTimeoutObserved -is [bool] -and $data.idleBeforeTimeoutObserved) -or
        ($observation.startupAllowed -eq $false -and $observation.recoveryAllowed -eq $false -and $observation.activity -ceq 'idle-observed')) {
     $lines+='Last local activity: idle observed before writer loss. Independent recovery checks remain required.'
    } elseif ($data.idleExceptionReported -is [bool] -and $data.idleExceptionReported) {
     $lines+='ARS recorded no active work immediately before an application error. The session was stopped. Transaction outcomes still need verification.'
    } else {$lines+='Last local activity: not proven settled. Review required.'}
    $lines+=''
   }
  } catch {}
  foreach ($key in $labels.Keys) {
   $result=if ($data.checks.$key -eq $true) {'Matched'} else {'Review required'}
   $lines+=($labels[$key]+': '+$result)
  }
  $lines+=''
  $lines+=if ($data.reconciliation.consistentAcrossSections -eq $true) {'Business reconciliation (one read-only snapshot):'} else {'Business reconciliation (snapshot unavailable):'}
  $sections=[ordered]@{business='Invoices and stock integrity';financial='Cash and customer balances';stockPayables='Stock and supplier estimates';partnerPayroll='Partner and payroll links';partner='Partner capital and drawings';imports='Import creditor balances';payroll='Salary, advances, EPF and ETF';inventory='Variant and Box/Piece valuation'}
  $states=@{'zero-balance-review'='Zero customer balances, posting off';'initial-stock-review'='Starting stock needs review';'credit-review'='Unposted credit sale review';'stock-link-review'='Stock issue review';'inactive-verified'='Checked tables empty';'selected-checks-match'='Selected checks match';'estimate-review'='Estimate review';'no-coverage'='No coverage';'review-required'='Review required';'unavailable'='Unavailable'}
  foreach ($key in $sections.Keys) {
   $value=[string]$data.reconciliation.sections.$key
   $label=if ($states.ContainsKey($value)) {$states[$value]} else {'Not inspected'}
   $lines+=($sections[$key]+': '+$label)
  }
  $lines+=''
  if ($data.checks.databaseIdentityMatched -ne $true) {$lines+='Next: Contact RS Nextward support. Database identity is not verified.'}
  elseif ($data.checks.noDatabaseActivityObserved -ne $true) {$lines+='Next: Stop & check recovery, then run diagnostics if needed.';Set-ArsRecoveryRecommendation 'drain'}
  elseif ($data.checks.evidenceIntegrityMatched -ne $true) {
   $guidance=Get-ArsReviewGuidance $data
   $support=Get-ArsSupportSummary $data
   if ($guidance) {$lines+='Next: '+$guidance}
   elseif ($support) {
    Set-ArsSupportSummary $support
    $lines=@('Next: Share the support summary. A backup or form alone cannot resolve these checks.','',$support,'')+$lines
   }
   elseif (Test-ArsReviewSuggestion $data) {$lines+='Next: Prepare incident review. Confirm the suggested backup.';Set-ArsRecoveryRecommendation 'review'}
   else {$lines+='Next: Create verified backup.';Set-ArsRecoveryRecommendation 'freshBackup'}
  }
  else {
   $diagnosticStage='approval-preflight'
   $diagnosticRaw=@(& $node (Join-Path $PSScriptRoot 'writer-loss-approval-workflow.mjs') $root $saved.database $saved.systemIdentifier $saved.databaseOid 'DIAGNOSE REVIEW APPROVAL')
   if ($LASTEXITCODE -ne 0) {throw 'Approval preflight unavailable.'}
   $details=($diagnosticRaw -join [Environment]::NewLine)|ConvertFrom-Json
   if ($details.startupAllowed -ne $false -or $details.recoveryAllowed -ne $false -or $details.state -cnotin @('approval-preflight-blocked','approval-preflight-matched')) {throw 'Unexpected approval diagnostic.'}
   $step=Get-ArsRetainedStep $data $details
   if ($step -cin @('credit-observation','setup-observation')) {
    $lines+='Administrator / support review can verify independent evidence only. If already verified, keep the result. This version cannot reopen billing for this incident.'
    Set-ArsRecoveryRecommendation 'approval'
   }
   elseif ($step -ceq 'approval') {$lines+='Next: Administrator / support review.';Set-ArsRecoveryRecommendation 'approval'}
   elseif ($step -clike 'ARS-*') {
    $support=$step
    if (($details.progress -ceq 'checks-open' -and $step -clike 'ARS-REVIEW*') -or ($details.progress -ceq 'operator-review' -and $step -clike 'ARS-FINDINGS*')) {
     $summary=Get-ArsSupportSummary $data
     if ($summary) {$support=$summary}
    }
    Set-ArsSupportSummary $support
    $lines+='Next: '+$step
    if ($support -cne $step) {$lines=@($support,'')+$lines}
    if ($step -clike 'ARS-REVIEW*' -or $step -clike 'ARS-CHANGED*') {
     $lines+=('Sections requiring review: '+(@($details.sections | Where-Object {$_ -cin @('business','financial','stockPayables','partnerPayroll','partner','imports','payroll','inventory')}) -join ', '))
    }
   } else {
    $lines+='Next: Verify review and backup. '+$step
    Set-ArsRecoveryRecommendation 'verifyReview'
   }
  }
  $lines+='External evidence and operator approval remain required.'
  # The recommendation comes first, not after the technical report.
  $next=@($lines | Where-Object {$_ -like 'Next:*'})
  $report=@($lines | Where-Object {$_ -notlike 'Next:*'})
  $status.Text=(@($next)+@('')+@($report)) -join [Environment]::NewLine
  $status.SelectionStart=0;$status.ScrollToCaret()
 } catch {
  Set-ArsRecoveryRecommendation
  Set-ArsSupportSummary
  if ($cashierMode) {$status.Text=Get-ArsCashierSummary $null;return}
  $status.Text='Recovery diagnostics unavailable at stage: '+$diagnosticStage+'. Contact RS Nextward support. Existing data and evidence retained; no recovery authorized.'
 } finally {
  if ($cashierMode) {
   $status.Text=$status.Text -replace '\r?\n',[Environment]::NewLine
   $script:cashierMessage=$status.Text
   # The detailed report needs a verified snapshot. When unavailable, copy
   # only a fixed support code and safety instructions, never raw diagnostics.
   if ($checkInApp) {
    Set-ArsSupportSummary
    $sub.Text='Next step  |  Check billing in ARS'
    $notice.Text='Only ARS can confirm when billing is available.'
    $form.ActiveControl=$close
    if ($OfferNormalRetry -and -not $FromBillingHold) {
     $status.Text="No incident file was found. Select Recover my shop to run the normal ARS startup checks again. Billing stays paused until they pass.`r`n`r`nDo not repeat an unconfirmed sale or payment."
     $sub.Text='Retry normal startup'
     $retryShop.Visible=$true
     $form.ActiveControl=$retryShop
    }
   } else {
    if (-not $script:supportSummary) {
     Set-ArsSupportSummary (Get-ArsCashierHandoff $script:cashierMessage)
    }
    $sub.Text='Billing paused  |  Administrator review'
    if ($script:cashierMessage -match '(?m)^Support code ARS-CHECKS\r?$') {
     $refresh.Visible=$false
     $notice.Text='These checks require review. Refreshing or reinstalling will not resolve them.'
    }
    else {$notice.Text='Copying does not send a message or change your records.'}
    $form.ActiveControl=$copySummary
    $testState=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
    if ($PSScriptRoot -ieq (Join-Path $testState 'prepared-releases\1.1.17\scripts') -and
        (Test-Path -LiteralPath (Join-Path $testState 'runtime\.ars-writer-loss.json') -PathType Leaf)) {
     $ownerReview.Visible=$true
     $notice.Text='Sole administrator? Select Recover as owner to check whether this interruption is eligible.'
    }
   }
  }
  $advancedRecovery.Enabled=$true
  $refresh.Enabled=$true
  $status.SelectionStart=0;$status.SelectionLength=0;$status.ScrollToCaret()
 }
})
$form.Add_Shown({
 $form.ActiveControl=$refresh
 if (-not $advancedRecovery.Checked) {$refresh.PerformClick()}
})
try {
 [void]$form.ShowDialog()
 if ($OfferNormalRetry -and -not $FromBillingHold -and $form.Tag -ceq 'retry-normal-start') {return 'retry-normal-start'}
 if ($FromBillingHold -and $form.Tag -ceq 'maintenance-menu') {return 'maintenance-menu'}
} finally { $form.Dispose() }
