# Native Windows CI only. Operates on a disposable receipt-bound transaction.
param([Parameter(Mandatory=$true)][string]$Control,[Parameter(Mandatory=$true)][string]$Stage)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or ($env:DATABASE_URL -cne 'postgresql://postgres@127.0.0.1:55432/hardware_pos_ci' -and $env:DATABASE_URL -cne 'postgresql://restore_admin@127.0.0.1:55433/ars_native_ci')) {throw 'Disposable native CI required.'}
. (Join-Path $PSScriptRoot 'windows-atomic-switch.ps1')
$Control=[IO.Path]::GetFullPath($Control)
$parent=[IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\')
if ((Split-Path -Parent $Control) -ine $parent -or (Split-Path -Leaf $Control) -cnotmatch '^ars-handoff-native-[a-f0-9]{32}$') {throw 'Unexpected disposable transaction directory.'}
$mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
$owned=$false
try {
 try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned transaction.'}
 if (-not $owned) {throw 'Another transaction is active.'}
 $before=Get-ArsSwitchInspection $Control
 $head=Read-ArsSwitchSnapshot (Join-Path $Control 'runtime-switch-journal.json')
 $r=$head.record
 if ($before.historyVerified -ne $true -or $before.state -cnotin @('switch-review-required','pointer-conflict') -or $r.selectionDigest -cnotmatch '^[A-F0-9]{64}$') {throw 'Invalid protected fixture transaction.'}
 $phase=$r.phase
 if ($Stage -ceq 'candidate-pointer-only' -and $phase -ceq 'prepared' -and $before.state -ceq 'switch-review-required' -and $before.interruptionBoundary -ceq 'none') {
  Set-ArsAtomicSwitchPointer $Control $r.previousDigest $r.candidateDigest $head.digest
 } elseif ($Stage -ceq 'candidate-selected' -and $phase -ceq 'prepared') {
  if ($before.interruptionBoundary -ceq 'none' -and $before.state -ceq 'switch-review-required') {
   Set-ArsAtomicSwitchPointer $Control $r.previousDigest $r.candidateDigest $head.digest
  } elseif ($before.interruptionBoundary -cne 'forward-pointer-replaced' -or $before.state -cne 'pointer-conflict') {throw 'Unrecognized forward interruption.'}
  $null=Add-ArsAtomicSwitchPhase $Control $r.switchId $r.previousDigest $r.candidateDigest $r.selectionDigest $phase $r.sequence $head.digest 'switched'
 } elseif ($Stage -ceq 'candidate-completed' -and $phase -ceq 'switched' -and $before.interruptionBoundary -ceq 'none' -and $before.state -ceq 'switch-review-required') {
  $null=Add-ArsAtomicSwitchPhase $Control $r.switchId $r.previousDigest $r.candidateDigest $r.selectionDigest $phase $r.sequence $head.digest 'completed'
 } elseif ($Stage -ceq 'candidate-returned' -and $phase -ceq 'switched') {
  $null=Add-ArsAtomicSwitchPhase $Control $r.switchId $r.previousDigest $r.candidateDigest $r.selectionDigest $phase $r.sequence $head.digest 'rollback-required'
 } elseif ($Stage -ceq 'rollback-selected' -and $phase -ceq 'rollback-required') {
  Set-ArsAtomicSwitchPointer $Control $r.candidateDigest $r.previousDigest $head.digest
 } elseif ($Stage -ceq 'rollback-returned' -and $phase -ceq 'rollback-required' -and $before.interruptionBoundary -ceq 'rollback-pointer-replaced') {
  $null=Add-ArsAtomicSwitchPhase $Control $r.switchId $r.previousDigest $r.candidateDigest $r.selectionDigest $phase $r.sequence $head.digest 'rolled-back'
 } else {throw 'Unexpected native handoff stage.'}
 $after=Get-ArsSwitchInspection $Control
 $pointer=(Read-ArsSwitchSnapshot (Join-Path $Control 'runtime-active.json')).record
 if ($after.historyVerified -ne $true -or $after.startupAllowed -ne $false -or $after.activationAllowed -ne $false) {throw 'Native handoff evidence failed.'}
 [ordered]@{phase=$after.phase;boundary=$after.interruptionBoundary;selectedDigest=$pointer.digest;activationAllowed=$false;startupAllowed=$false} | ConvertTo-Json -Compress
} finally {if ($owned) {$mutex.ReleaseMutex()};$mutex.Dispose()}
