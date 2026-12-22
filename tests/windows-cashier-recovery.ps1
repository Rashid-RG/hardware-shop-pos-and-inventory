# Load only the two presentation functions. Never open a real incident or database.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$file=Join-Path $PSScriptRoot '..\scripts\show-windows-recovery-center.ps1'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
if ($errors.Count) {throw ($errors -join ' ')}
foreach ($name in @('Read-ArsIncidentReviewNotes','Get-ArsCashierSummary')) {
 $fn=$ast.Find({param($item) $item -is [Management.Automation.Language.FunctionDefinitionAst] -and $item.Name -eq $name},$true)
 if (-not $fn) {throw "Missing $name"}
 . ([scriptblock]::Create($fn.Extent.Text))
}
$checks=@{databaseIdentityMatched=$true;noDatabaseActivityObserved=$true;evidenceIntegrityMatched=$true;restoreReceiptMatched=$true}
$data=@{state='preflight-matched-review-required';checks=$checks;database='private-fixture'}
$summary=Get-ArsCashierSummary $data
if ($summary -notmatch 'ARS-REVIEW' -or $summary -match 'private-fixture' -or $summary -notmatch 'Do not repeat') {throw 'Cashier summary failed'}
$checks.noDatabaseActivityObserved=$false
if ((Get-ArsCashierSummary $data) -notmatch 'ARS-SESSION') {throw 'Unsettled session not reported'}
if ((Get-ArsCashierSummary $null) -notmatch 'ARS-CHECK') {throw 'Missing report not handled'}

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
