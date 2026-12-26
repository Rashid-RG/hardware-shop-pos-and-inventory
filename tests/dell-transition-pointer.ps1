# CI-only pointer test. This selection is confined to a new fixture directory,
# never the installed release location. It cannot authorize application startup.
param([string]$Root)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or (Split-Path -Parent $Root) -ine $env:RUNNER_TEMP -or (Split-Path -Leaf $Root) -notmatch '^ars-113-lab-[a-z0-9]+$') { throw 'Disposable Windows runner required' }
. "$PSScriptRoot\..\scripts\windows-atomic-switch.ps1"
. "$PSScriptRoot\..\scripts\windows-prepared-fingerprint.ps1"
$previous=Join-Path $env:RUNNER_TEMP 'app110'
$candidate=Join-Path $Root 'RS Nextward\ARS Distributor\prepared-releases\1.1.3'
Assert-ArsPreparedFingerprint $candidate | Out-Null
$old=(Get-ArsPreparedFingerprint $previous).digest
$new=(Get-ArsPreparedFingerprint $candidate).digest
$txn=Join-Path $Root 'transition-fixture'
New-Item -ItemType Directory -Path $txn | Out-Null
$mutex=New-Object Threading.Mutex($false,('Local\ars-ci-'+(Split-Path $Root -Leaf)))
if (!$mutex.WaitOne(0)) { throw 'CI launcher mutex busy' }
try {
 $id=[guid]::NewGuid().ToString('N')
 $receipt=Join-Path $Root 'fixture-selection.json'
 Write-ArsSwitchNew $receipt ([ordered]@{schema=1;kind='windows-protected-release-selection';switchId=$id;selection=@{previousBuildDigest=$old;candidateDigest=$new;selectionVerified=$true};activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false;continuousExclusionVerified=$false})
 $hash=(Get-FileHash -LiteralPath $receipt).Hash
 $initial=Initialize-ArsAtomicSwitch $txn $receipt $hash
 Set-ArsAtomicSwitchPointer $txn $old $new $initial.digest | Out-Null
 $switched=Add-ArsAtomicSwitchPhase $txn $id $old $new $hash prepared 1 $initial.digest switched
 if ((Read-ArsSwitchSnapshot "$txn\runtime-active.json").record.digest -cne $new -or (Read-ArsSwitchSnapshot "$txn\runtime-previous.json").record.digest -cne $old) { throw 'Pointer verification failed' }
 $finished=Add-ArsAtomicSwitchPhase $txn $id $old $new $hash switched 2 $switched.digest completed
 $review=Get-ArsSwitchInspection $txn
 if (!$review.historyVerified -or $review.phase -ne 'completed' -or $finished.sequence -ne 3) {throw 'Incomplete pointer journal'}
 [pscustomobject]@{digest=$new;server=(Get-FileHash "$candidate\dist\server.cjs").Hash;phase=$review.phase} | ConvertTo-Json -Compress
} finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
