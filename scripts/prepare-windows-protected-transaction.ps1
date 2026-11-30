# Prepare an installed recovery-local switch transaction, not the live pointer.
# Invoked by the protected Node coordinator while database locks are held.
param([Parameter(Mandatory=$true)][string]$RecoveryId,
      [Parameter(Mandatory=$true)][string]$SwitchId,
      [Parameter(Mandatory=$true)][string]$SelectionDigest)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-atomic-switch.ps1')
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
if ($RecoveryId -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?-[a-f0-9]{32}$' -or $SwitchId -cnotmatch '^[a-f0-9]{32}$' -or $SelectionDigest -cnotmatch '^[A-F0-9]{64}$') {throw 'Invalid transaction binding.'}
$root=Split-Path -Parent $PSScriptRoot
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$control=Join-Path $state 'desktop-control'
$folder=Join-Path (Join-Path $state 'update-recovery') $RecoveryId
$source=Join-Path $folder ('release-selection-'+$SwitchId+'.json')
$target=Join-Path $folder ('switch-transaction-'+$SwitchId)
Assert-ArsSwitchDirectory $folder
$binding=Get-ArsInstalledLifecycleBinding $root $control
Assert-ArsAdapterDefaultControl $binding
$null=Assert-ArsInstalledLifecycleStopped $binding
$receipt=Read-ArsSwitchSnapshot $source
$intent=Read-ArsSwitchSnapshot (Join-Path $control 'runtime-switch-intent.json')
if ($receipt.digest -cne $SelectionDigest -or $receipt.record.switchId -cne $SwitchId -or $intent.record.switchId -cne $SwitchId -or $receipt.record.intentDigest -cne $intent.digest -or $receipt.record.selection.previousProject -ine $root -or $intent.record.binding.recoveryId -cne $RecoveryId -or $receipt.record.selection.candidateDigest -cne $intent.record.binding.candidateDigest -or $receipt.record.selection.previousBuildDigest -cne $intent.record.binding.previousBuildDigest) {throw 'Installed transaction binding mismatch.'}
$partial=Get-ArsPartialSwitchPreparation $target $receipt
if ($partial.matched) {
 if ($partial.stage -ceq 'directory-missing') {
  [void][IO.Directory]::CreateDirectory($target)
  $null=Initialize-ArsAtomicSwitch $target $source $SelectionDigest
 } else {
  $null=Resume-ArsAtomicSwitchPreparation $target $source $SelectionDigest
 }
}
Assert-ArsSwitchDirectory $target
$review=Get-ArsSwitchInspection $target
$head=Read-ArsSwitchSnapshot (Join-Path $target 'runtime-switch-journal.json')
$pointer=Read-ArsSwitchSnapshot (Join-Path $target 'runtime-active.json')
$copy=Read-ArsSwitchSnapshot (Join-Path $target 'release-selection.json')
if ($review.historyVerified -ne $true -or $review.state -cne 'switch-review-required' -or $review.phase -cne 'prepared' -or $head.record.sequence -ne 1 -or $head.record.switchId -cne $SwitchId -or $head.record.selectionDigest -cne $SelectionDigest -or $copy.digest -cne $SelectionDigest -or $pointer.record.digest -cne $receipt.record.selection.previousBuildDigest -or $pointer.record.activationAllowed -isnot [bool] -or $pointer.record.activationAllowed) {throw 'Existing transaction is incomplete or differs; retain for recovery.'}
if ((Read-ArsSwitchSnapshot $source).digest -cne $SelectionDigest -or (Read-ArsSwitchSnapshot (Join-Path $control 'runtime-switch-intent.json')).digest -cne $intent.digest) {throw 'Transaction evidence changed.'}
$null=Assert-ArsInstalledLifecycleStopped $binding
[ordered]@{schema=1;kind='windows-prepared-switch-transaction';switchId=$SwitchId;selectionDigest=$SelectionDigest;journalDigest=$head.digest;pointerDigest=$pointer.digest;phase='prepared';activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false} | ConvertTo-Json -Compress
