$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -ne 5) {throw 'Use Windows PowerShell'}
$path=(Resolve-Path 'scripts/show-windows-recovery-center.ps1').Path
$tokens=$null
$errors=$null
$tree=[System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors)
if ($errors.Count) {throw 'Recovery Center parse failure'}
foreach ($name in @('Test-ArsSetupReviewProfile','Test-ArsCreditReviewProfile','Get-ArsSupportSummary','Get-ArsReviewGuidance','Get-ArsRetainedStep','Test-ArsCheckInApp','Get-ArsCashierSummary','Get-ArsCashierHandoff')) {
 $fn=$tree.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true)
 if (!$fn) {throw 'Missing routing function'}
 . ([scriptblock]::Create($fn.Extent.Text))
}
$d=[pscustomobject]@{
 state='preflight-blocked';reviewIncident=('a'*64);reviewEntry='new';startupAllowed=$false;recoveryAllowed=$false
 checks=[pscustomobject]@{incidentRetained=$true;databaseIdentityMatched=$true;noDatabaseActivityObserved=$true;evidenceIntegrityMatched=$false;restoreReceiptMatched=$false}
 reconciliation=[pscustomobject]@{consistentAcrossSections=$true;allSectionsAvailable=$true
 reviewHints=[pscustomobject]@{recentInvoice='credit-linked'}
 sections=[pscustomobject]@{business='selected-checks-match';financial='credit-review';stockPayables='estimate-review';partnerPayroll='selected-checks-match';partner='inactive-verified';imports='inactive-verified';payroll='inactive-verified';inventory='stock-link-review'}}
}
# Dell TEST: an idle exception hint explains the pause but grants no access.
$idle=$d | ConvertTo-Json -Depth 8 | ConvertFrom-Json
$idle | Add-Member -NotePropertyName idleExceptionReported -NotePropertyValue $true
$idle.reconciliation.sections.payroll='no-coverage'
$idle.reconciliation.reviewHints.recentInvoice='empty'
$message=Get-ArsCashierSummary $idle
if ($message -notlike '*application error while idle*' -or
    !$message.Contains([Environment]::NewLine+'Support code ARS-CHECKS'+[Environment]::NewLine) -or
    (Get-ArsCashierHandoff $message) -notlike 'ARS-CHECKS |*') {throw 'Missing idle cause or support code'}
$idle.checks.databaseIdentityMatched=$false
if ((Get-ArsCashierSummary $idle) -notlike '*ARS-IDENTITY*') {throw 'Idle hint hid the binding failure'}
$idle.checks.databaseIdentityMatched=$true
$idle.idleExceptionReported='true'
if ((Get-ArsCashierSummary $idle) -like '*application error while idle*') {throw 'Untyped idle claim'}
if (!(Test-ArsCreditReviewProfile $d) -or (Get-ArsReviewGuidance $d) -or (Get-ArsSupportSummary $d)) {throw 'Review incorrectly hidden'}
foreach ($key in @($d.reconciliation.sections.PSObject.Properties.Name)) {
 $old=$d.reconciliation.sections.$key
 $d.reconciliation.sections.$key='no-coverage'
 if ((Test-ArsCreditReviewProfile $d) -or !(Get-ArsSupportSummary $d)) {throw "Missing coverage overlooked for $key"}
 $d.reconciliation.sections.$key=$old
}
$d.checks.noDatabaseActivityObserved=$false
if (!(Get-ArsReviewGuidance $d)) {throw 'Active session must block'}
$d.checks.noDatabaseActivityObserved=$true
$d.reviewEntry='retained'
$d.checks.evidenceIntegrityMatched=$true
$d.checks.restoreReceiptMatched=$true
$d.state='preflight-matched-review-required'
if ((Get-ArsReviewGuidance $d) -notlike 'A review is already*') {throw 'Repeated review'}
$details=@{reviewIncident=$d.reviewIncident;state='approval-preflight-matched';progress='closure-disabled';startupAllowed=$false;recoveryAllowed=$false}
if ((Get-ArsRetainedStep $d $details) -notlike 'ARS-HOLD*') {throw 'Closure gate lost'}
Write-Output 'Recovery routing passed. Session and live closure gates retained.'
$details.progress='credit-observation-only'
if ((Get-ArsRetainedStep $d $details) -cne 'credit-observation') {throw 'Protected credit review inaccessible'}
foreach ($key in @($d.checks.PSObject.Properties.Name)) {
 $d.checks.$key=$false
 if ((Get-ArsRetainedStep $d $details) -notlike 'ARS-CHECK*') {throw "Lost $key check"}
 $d.checks.$key=$true
}
$details.startupAllowed=$true
if ((Get-ArsRetainedStep $d $details) -notlike 'ARS-CHECK*') {throw 'Unexpected launch permission'}
$details.startupAllowed=$false
$details.state='approval-preflight-blocked'
$details.progress='legacy-credit-comparison'
if ((Get-ArsRetainedStep $d $details) -notlike 'ARS-CHANGED*five unresolved*') {throw 'Legacy review unclear'}
$d.reconciliation.sections.inventory='review-required'
if ((Get-ArsRetainedStep $d $details) -notlike 'ARS-CHECK*') {throw 'Unexpected live profile'}

$d.reconciliation.sections.inventory='initial-stock-review'
$d.reconciliation.sections.financial='zero-balance-review'
$d.reconciliation.reviewHints.recentInvoice='empty'
$d.state='preflight-blocked'
$d.reviewEntry='new'
$d.checks.evidenceIntegrityMatched=$false
$d.checks.restoreReceiptMatched=$false
if (!(Test-ArsSetupReviewProfile $d) -or (Get-ArsReviewGuidance $d) -or (Get-ArsSupportSummary $d)) {throw 'Setup review blocked'}
if ((Get-ArsCashierSummary $d) -notmatch 'verify the backup, customers and starting stock') {throw 'Missing setup guidance'}
foreach ($key in @($d.reconciliation.sections.PSObject.Properties.Name)) {
 $old=$d.reconciliation.sections.$key
 $d.reconciliation.sections.$key='no-coverage'
 if ((Test-ArsSetupReviewProfile $d) -or !(Get-ArsSupportSummary $d)) {throw "Setup coverage lost for $key"}
 $d.reconciliation.sections.$key=$old
}
$d.reconciliation.reviewHints.recentInvoice='linked'
if ((Test-ArsSetupReviewProfile $d) -or !(Get-ArsSupportSummary $d)) {throw 'Invoice ignored'}
$d.reconciliation.reviewHints.recentInvoice='empty'
$d.reviewEntry='retained'
$d.checks.evidenceIntegrityMatched=$true
$d.checks.restoreReceiptMatched=$true
$d.state='preflight-matched-review-required'
$details.state='approval-preflight-matched'
$details.progress='setup-observation-only'
if ((Get-ArsRetainedStep $d $details) -cne 'setup-observation') {throw 'Setup observation unavailable'}
foreach ($key in @($d.checks.PSObject.Properties.Name)) {
 $d.checks.$key=$false
 if ((Get-ArsRetainedStep $d $details) -notlike 'ARS-CHECK*') {throw "Setup lost $key check"}
 $d.checks.$key=$true
}
$details.progress='credit-observation-only'
if ((Get-ArsRetainedStep $d $details) -notlike 'ARS-CHECK*') {throw 'Mixed review profiles'}
Write-Output 'Starting stock review routed without activation.'

$packed=[pscustomobject]@{
 state='preflight-blocked';reviewIncident=('a'*64);reviewEntry='new';startupAllowed=$false;recoveryAllowed=$false
 checks=[pscustomobject]@{incidentRetained=$true;databaseIdentityMatched=$true;noDatabaseActivityObserved=$true;evidenceIntegrityMatched=$false;restoreReceiptMatched=$false}
 reconciliation=[pscustomobject]@{consistentAcrossSections=$true;allSectionsAvailable=$true
 reviewHints=[pscustomobject]@{recentInvoice='packed-credit-compared';financial=@('posting-off');inventory=@('inventory-setup')}
 sections=[pscustomobject]@{business='selected-checks-match';financial='review-required';stockPayables='estimate-review';partnerPayroll='selected-checks-match';partner='no-coverage';imports='no-coverage';payroll='no-coverage';inventory='review-required'}}
}
$summary=Get-ArsSupportSummary $packed
if ($summary -notlike 'ARS-CHECKS*verified incident backup record*converting packs to pieces*stock value remain unverified*' -or
    $summary -like '*Only completed*' -or (Test-ArsCreditReviewProfile $packed) -or (Test-ArsSetupReviewProfile $packed)) {
 throw 'Packed credit comparison must stay a support finding'
}
$packed.checks.noDatabaseActivityObserved=$false
if (Get-ArsSupportSummary $packed) {throw 'Busy database showed retained backup comparison'}
