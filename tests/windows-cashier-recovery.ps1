# Load only the presentation functions. Never open a real incident or database.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$file=Join-Path $PSScriptRoot '..\scripts\show-windows-recovery-center.ps1'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
if ($errors.Count) {throw ($errors -join ' ')}
foreach ($name in @('Test-ArsSetupReviewProfile','Test-ArsCreditReviewProfile','Get-ArsRestartMessage','Get-ArsFollowupTopics','Get-ArsRetainedStep','Read-ArsIncidentReviewNotes','Get-ArsCashierHandoff','Test-ArsCheckInApp','Get-ArsCashierSummary','Get-ArsSupportSummary','Get-ArsReviewGuidance','Test-ArsReviewSuggestion')) {
 $fn=$ast.Find({param($item) $item -is [Management.Automation.Language.FunctionDefinitionAst] -and $item.Name -eq $name},$true)
 if (-not $fn) {throw "Missing $name"}
 . ([scriptblock]::Create($fn.Extent.Text))
}
$restart=@{state='incident-restarted';processId=123;operationalReady=$true;businessTrafficConfirmed=$true;restartResultRetained=$true;liveRestorePerformed=$false}
if ((Get-ArsRestartMessage $restart) -notmatch 'ready for normal billing') {throw 'Confirmed restart unavailable'}
foreach ($key in @('state','processId','operationalReady','businessTrafficConfirmed','restartResultRetained','liveRestorePerformed')) {
 $badRestart=$restart.Clone()
 $badRestart[$key]='true'
 if ((Get-ArsRestartMessage $badRestart) -notmatch 'ARS-RESTART') {throw 'Unverified restart appeared ready'}
 $badRestart.Remove($key)
 if ((Get-ArsRestartMessage $badRestart) -notmatch 'Do not restart') {throw 'Incomplete restart result accepted'}
}
$savedCheck=@{reviewIncident='a'*64}
$details=@{reviewIncident='a'*64;startupAllowed=$false;recoveryAllowed=$false;state='approval-preflight-blocked'}
foreach ($code in @('receipt-conflict','request-conflict','snapshot-conflict','snapshot-changed','checks-open','operator-review','private-fixture')) {
 $details.progress=$code
 $step=Get-ArsRetainedStep $savedCheck $details
 if ($step -cnotlike 'ARS-*' -or $step -match 'private-fixture|aaaaaaaa') {throw 'Unsafe saved incident message'}
}
$details.progress='operator-review'
$details.followup=@{status='missing';incidentDigest='a'*64;evidenceDigest='c'*64;topics=@('payments','inventory')}
if ((Get-ArsFollowupTopics $details) -cne 'Payments, Stock') {throw 'Follow-up scope missing'}
$details.followup.topics=@('payments','private-fixture')
if (Get-ArsFollowupTopics $details) {throw 'Unknown follow-up topic'}
$details.followup.topics=@('invoices')
$details.followup.incidentDigest='b'*64
if (Get-ArsFollowupTopics $details) {throw 'Wrong incident'}
$details.followup.incidentDigest=$details.reviewIncident
$details.followup.status='recorded'
if ((Get-ArsFollowupTopics $details) -or (Get-ArsRetainedStep $savedCheck $details) -notmatch 'Follow-up on file') {throw 'Duplicate follow-up offered'}
$details.followup.comparison='pending'
if ((Get-ArsRetainedStep $savedCheck $details) -notmatch 'compare the isolated backup') {throw 'Comparison guidance missing'}
$details.followup.comparison='blocked'
if ((Get-ArsRetainedStep $savedCheck $details) -match 'compare the isolated backup') {throw 'Comparison suggested with open checks'}
$details.followup.comparison='on-file'
if ((Get-ArsRetainedStep $savedCheck $details) -notmatch 'Do not repeat') {throw 'Duplicate comparison suggested'}
$details.Remove('followup')
foreach ($code in @('resume-receipt','resume-request','resume-snapshot')) {
 $details.progress=$code
 if ((Get-ArsRetainedStep $savedCheck $details) -notmatch 'existing backup|saved review') {throw 'Missing continuation step'}
}
$details.state='approval-preflight-matched'
$details.progress='closure-disabled'
if ((Get-ArsRetainedStep $savedCheck $details) -notmatch 'cannot reopen billing') {throw 'Unavailable closure suggested'}
$details.progress='review-only'
if ((Get-ArsRetainedStep $savedCheck $details) -cne 'approval') {throw 'Explicit review unavailable'}
$details.reviewIncident='b'*64
if ((Get-ArsRetainedStep $savedCheck $details) -cnotlike 'ARS-CHECK*') {throw 'Changed incident accepted'}
# A missing incident is a status check, never a billing clearance.
$absent=@{state='no-incident-record';startupAllowed=$false;recoveryAllowed=$false}
$prompt=Get-ArsCashierSummary $absent
if (-not (Test-ArsCheckInApp $absent) -or $prompt -notmatch 'Close this window' -or
    $prompt -notmatch 'cannot unlock billing' -or $prompt -match 'Copy support summary') {throw 'Misleading status action'}
foreach ($key in @('startupAllowed','recoveryAllowed')) {
 foreach ($invalid in @($true,'false',0,$null)) {
  $bad=$absent.Clone()
  $bad[$key]=$invalid
  if ((Test-ArsCheckInApp $bad) -or (Get-ArsCashierSummary $bad) -notmatch 'Copy support summary') {throw 'Invalid status accepted'}
 }
}
$checks=@{databaseIdentityMatched=$true;noDatabaseActivityObserved=$true;evidenceIntegrityMatched=$true;restoreReceiptMatched=$true}
$data=@{state='preflight-matched-review-required';checks=$checks;database='private-fixture'}
$summary=Get-ArsCashierSummary $data
if ($summary -notmatch 'ARS-REVIEW' -or $summary -match 'private-fixture' -or $summary -notmatch 'Do not repeat') {throw 'Cashier summary failed'}
foreach ($key in @('databaseIdentityMatched','noDatabaseActivityObserved','evidenceIntegrityMatched','restoreReceiptMatched')) {
 $checks[$key]='true'
 $prompt=Get-ArsCashierSummary $data
 if ($prompt -match 'ARS-REVIEW|private-fixture' -or $prompt -notmatch 'Copy support summary') {throw 'Unverified report shown as matched'}
 $checks[$key]=$true
}
$checks.noDatabaseActivityObserved=$false
if ((Get-ArsCashierSummary $data) -notmatch 'ARS-SESSION') {throw 'Unsettled session not reported'}
if ((Get-ArsCashierSummary $null) -notmatch 'ARS-CHECK') {throw 'Missing report not handled'}
foreach ($code in @('CHECK','CHECKS','STATUS','SESSION','IDENTITY','EVIDENCE','REVIEW','FINDINGS')) {
 $handoff=Get-ArsCashierHandoff ("private-fixture`r`nSupport code ARS-$code`r`nprivate-fixture")
 if ($handoff -cnotlike "ARS-$code | *" -or $handoff -match 'private-fixture') {throw 'Unsafe cashier handoff'}
}
if ((Get-ArsCashierHandoff 'Support code ARS-REVIEW private-fixture') -cnotlike 'ARS-CHECK | *') {throw 'Unexpected support text copied'}

# A verified backup cannot replace an existing incident review.
$checks.noDatabaseActivityObserved=$true
$checks.incidentRetained=$true
$data.startupAllowed=$false
$data.recoveryAllowed=$false
$data.reviewEntry='retained'
$data.heartbeatTimeoutObserved=$true
$summary=Get-ArsCashierSummary $data
if ($summary -notmatch 'took too long' -or $summary -notmatch 'No new form' -or $summary -notmatch 'Billing is paused' -or $summary -notmatch 'ARS-REVIEW') {throw 'Timeout guidance missing'}
$data.idleBeforeTimeoutObserved=$true
$idleMessage=Get-ArsCashierSummary $data
if ($idleMessage -notmatch 'idle session' -or $idleMessage -notmatch 'still needs verification' -or $idleMessage -notmatch 'Billing is paused') {throw 'Missing protected idle observation'}
$data.idleBeforeTimeoutObserved='true'
if ((Get-ArsCashierSummary $data) -match 'idle session') {throw 'Invalid idle hint accepted'}
$data.Remove('idleBeforeTimeoutObserved')
$data.heartbeatTimeoutObserved='private-fixture'
if ((Get-ArsCashierSummary $data) -match 'took too long|private-fixture') {throw 'Invalid diagnostic displayed'}
$data.reviewIncident='a'*64
$script:verifiedReviewIncident=$data.reviewIncident
$script:verifiedReviewArchive='ars-fixture-with-uploads.dump'
if (-not (Test-ArsReviewSuggestion $data)) {throw 'Fresh backup was not suggested for its incident'}
$data.reviewIncident='b'*64
if (Test-ArsReviewSuggestion $data) {throw 'Backup suggested for another incident'}
$sections=@{business='selected-checks-match';financial='review-required';stockPayables='estimate-review';partnerPayroll='selected-checks-match';partner='no-coverage';imports='no-coverage';payroll='no-coverage';inventory='review-required'}
$data.reconciliation=@{consistentAcrossSections=$true;sections=$sections}
if ((Get-ArsReviewGuidance $data) -notmatch 'ARS-REVIEW') {throw 'Existing unresolved review sent back to form'}
$data.reconciliation.reviewHints=@{financial=@('posting-off','private-fixture');inventory=@('inventory-setup','product-data')}
$data.heartbeatTimeoutObserved=$true
$data.unresolvedFindings=@('payments','previousSession','private-fixture')
$flagged=Get-ArsSupportSummary $data
if ($flagged -notmatch 'Previous session, Payments' -or $flagged -match 'private-fixture') {throw 'Unsafe operator findings summary'}
if ((Get-ArsCashierSummary $data) -notmatch 'ARS-FINDINGS') {throw 'Missing retained findings warning'}
$data.Remove('unresolvedFindings')
$only=Get-ArsSupportSummary $data
foreach ($phrase in @('timed out','ledger posting is off','inventory account link','product quantities','Partner accounts, Imports, Payroll','Billing paused')) {
 if ($only -notmatch $phrase) {throw "Support guidance missing $phrase"}
}
if ($only -match 'private-fixture|compare ledger balances|bbbbbbbb') {throw 'Unexpected data in summary'}
$data.reconciliation.reviewHints.recentInvoice='linked'
$linked=Get-ArsSupportSummary $data
if ($linked -notmatch 'one matching payment entry' -or $linked -notmatch 'last attempt may be different') {throw 'Missing scope of invoice comparison'}
$data.reconciliation.reviewHints.recentInvoice='payment-review'
if ((Get-ArsSupportSummary $data) -notmatch 'duplicate entries') {throw 'Missing payment warning'}
foreach ($bad in @('private-fixture','LINKED',@('linked','private-fixture'))) {
 $data.reconciliation.reviewHints.recentInvoice=$bad
 if ((Get-ArsSupportSummary $data) -cne $only) {throw 'Unexpected invoice hint displayed'}
}
$data.reconciliation.reviewHints.financial=@('balance-difference')
if ((Get-ArsSupportSummary $data) -notmatch 'compare ledger balances') {throw 'Balance difference missing'}
$data.checks.restoreReceiptMatched=$false
if (Get-ArsSupportSummary $data) {throw 'Summary shown without restore verification'}
$data.checks.restoreReceiptMatched=$true
$data.reconciliation.consistentAcrossSections=$false
if (Get-ArsSupportSummary $data) {throw 'Mixed snapshots'}
$data.reconciliation.consistentAcrossSections=$true
foreach ($key in @($sections.Keys)) {$sections[$key]='selected-checks-match'}
if (Get-ArsSupportSummary $data) {throw 'Stale support summary'}
if ((Get-ArsReviewGuidance $data) -notmatch 'already on file') {throw 'Duplicate review offered'}
$checks.evidenceIntegrityMatched=$false
$checks.restoreReceiptMatched=$false
$data.state='preflight-blocked'
if ((Get-ArsReviewGuidance $data) -notmatch 'ARS-EVIDENCE') {throw 'Partial review offered'}
$data.reviewEntry='new'
if ((Get-ArsReviewGuidance $data) -cne '') {throw 'First review blocked'}
if (Get-ArsSupportSummary $data) {throw 'Unnecessary escalation on matched checks'}
$sections.inventory='estimate-review'
if (Get-ArsSupportSummary $data) {throw 'Estimate alone blocked first review'}
foreach ($gap in @('no-coverage','review-required','unavailable')) {
 $sections.financial=$gap
 $report=Get-ArsSupportSummary $data
 if ($report -notmatch 'ARS-CHECKS' -or $report -notmatch 'Cash and customer balances' -or
     $report -match 'verified backup|existing review|private-fixture|bbbbbbbb') {throw 'New incident summary incorrect'}
 $plain=Get-ArsCashierSummary $data
 if ($plain -notmatch 'Copy support summary' -or $plain -notmatch 'ARS-CHECKS' -or $plain -notmatch 'Do not repeat') {throw 'Missing cashier handoff'}
 if ((Get-ArsReviewGuidance $data) -cne '') {throw 'Explicit support review was disabled'}
}
foreach ($key in @('restoreReceiptMatched','evidenceIntegrityMatched')) {
 $checks[$key]=$true
 if (Get-ArsSupportSummary $data) {throw 'Partial review mistaken for first review'}
 $checks[$key]=$false
}
$checks.databaseIdentityMatched='true'
if (Get-ArsSupportSummary $data) {throw 'String identity accepted'}
$checks.databaseIdentityMatched=$true
$data.reviewEntry='unknown'
if (Get-ArsSupportSummary $data) {throw 'Unknown review accepted'}
$data.reviewEntry='new'
$data.reviewIncident='invalid'
if (Get-ArsSupportSummary $data) {throw 'Missing incident binding'}
$data.reviewIncident='b'*64
$checks.noDatabaseActivityObserved=$false
if (-not (Get-ArsReviewGuidance $data)) {throw 'Unsettled session offered a review'}

function Enable-ArsMaintenanceViewport($window) {
 $window.Add_Shown({
  param($sender,$eventArgs)
  try {
   $boxes=@($sender.Controls | Where-Object {$_ -is [Windows.Forms.ComboBox]})
   if ($boxes.Count -ne 5 -or @($boxes | Where-Object {$_.SelectedIndex -ne -1}).Count) {throw 'Unexpected default finding'}
   if ($script:cancelReview) {$sender.CancelButton.PerformClick();return}
   $sender.AcceptButton.PerformClick()
   if ($sender.DialogResult -ne 'None') {throw 'Missing reference accepted'}
   $sender.Controls['recordReference'].Text='Day book 12'
   $sender.AcceptButton.PerformClick()
   if ($sender.DialogResult -ne 'None') {throw 'Missing answers accepted'}
   foreach ($box in $boxes) {$box.SelectedIndex=2}
   $sender.Controls['invoices'].SelectedIndex=1
   $sender.Controls['inventory'].SelectedIndex=0
   $sender.AcceptButton.PerformClick()
   if ($sender.DialogResult -ne 'OK') {throw 'Explicit results not accepted'}
  } catch {
   $script:reviewError=$_.Exception.Message
   $sender.Close()
  }
 })
}
$owner=New-Object Windows.Forms.Form
try {
 foreach ($script:cancelReview in @($true,$false)) {
  $script:reviewError=$null
  $result=Read-ArsIncidentReviewNotes $owner 'sample.dump'
  if ($script:reviewError) {throw $script:reviewError}
  if ($script:cancelReview) {
   if ($null -ne $result) {throw 'Cancellation retained findings'}
  } elseif ($result.Count -ne 5 -or $result.previousSession -notmatch 'Unable to verify' -or $result.invoices -notmatch 'Difference found' -or $result.inventory -notmatch 'Matches') {throw 'Incorrect findings'}
  elseif (@($result.Values | Where-Object {$_ -notmatch 'Day book 12'}).Count) {throw 'Missing shared record reference'}
 }
} finally {$owner.Dispose()}
