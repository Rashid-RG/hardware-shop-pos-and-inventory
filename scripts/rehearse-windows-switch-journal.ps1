# Disposable persistent switch journal rehearsal. No installation or database access.
param([switch]$Rollback,[switch]$RepairFixture,[switch]$HttpReadiness,[switch]$FailedRollback,[switch]$CandidateExited)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-atomic-switch.ps1')
. (Join-Path $PSScriptRoot 'windows-repair-interruption.ps1')
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('ars-switch-journal-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
$journal=Join-Path $root 'runtime-switch-journal.json'
$pointer=Join-Path $root 'runtime-active.json'
$id=[guid]::NewGuid().ToString('N')
$old='a'*64
$new='b'*64
$utf8=New-Object Text.UTF8Encoding($false)
$script:phase=''
$script:sequence=0
$script:lastDigest=''
function Write-New([string]$Path,$Value) {
 $bytes=$utf8.GetBytes(($Value | ConvertTo-Json -Compress -Depth 5))
 $file=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try {$file.Write($bytes,0,$bytes.Length);$file.Flush($true)} finally {$file.Dispose()}
}
function Record-Phase([string]$Next) {
 $result=Add-ArsAtomicSwitchPhase $root $id $old $new $selectionDigest $script:phase $script:sequence $script:lastDigest $Next
 $script:phase=$result.phase
 $script:sequence=$result.sequence
 $script:lastDigest=$result.digest
}
function Select-Pointer([string]$Expected,[string]$Next,[string]$Retained) {
 $required=if ($script:phase -ceq 'prepared') {'runtime-previous.json'} else {'runtime-failed-candidate.json'}
 if ($Retained -cne $required) {throw 'Unexpected retained pointer name.'}
 Set-ArsAtomicSwitchPointer $root $Expected $Next $script:lastDigest
}
# Fixture-only continuation: reconstruct coordinator state from persisted
# evidence instead of trusting the in-memory phase before interruption.
function Resume-FixtureBoundary($Reviewed,[string]$Boundary,[string]$Next) {
 $check=Confirm-ArsSwitchReview $root $Reviewed
 if (-not $check.reviewMatched) {throw 'Stale fixture recovery review.'}
 $current=Get-ArsSwitchInspection $root
 if ($current.interruptionBoundary -cne $Boundary -or $current.evidenceInventory -cne $Reviewed.evidenceInventory) {throw 'Unexpected fixture recovery boundary.'}
 $snapshot=Read-ArsSwitchSnapshot $journal
 $inventory=$Reviewed.evidenceInventory|ConvertFrom-Json
 if ($snapshot.digest -cne $inventory.'runtime-switch-journal.json') {throw 'Fixture journal changed.'}
 if (($Boundary -ceq 'forward-pointer-replaced' -and $Next -cne 'switched') -or
     ($Boundary -ceq 'rollback-pointer-replaced' -and $Next -cnotin @('rolled-back','manual-recovery-required'))) {throw 'Invalid fixture continuation.'}
 $script:phase=$snapshot.record.phase
 $script:sequence=$snapshot.record.sequence
 $script:lastDigest=$snapshot.digest
 $pointerBefore=(Read-ArsSwitchSnapshot $pointer).digest
 Record-Phase $Next
 $after=Get-ArsSwitchInspection $root
 if ($after.historyVerified -ne $true -or $after.phase -cne $Next -or $after.startupAllowed -ne $false -or
     (Read-ArsSwitchSnapshot $pointer).digest -cne $pointerBefore) {throw 'Fixture continuation verification failed.'}
}
function Test-ReleaseReadiness([string]$Actual,[string]$Expected,[string]$Mode='normal') {
 & node (Join-Path $PSScriptRoot 'rehearse-release-http.mjs') $Actual $Expected $Mode 2>$null
 if ($LASTEXITCODE -eq 2) {return $false}
 if ($LASTEXITCODE -ne 0) {throw 'HTTP readiness fixture failed.'}
 return $true
}
try {
 if ($CandidateExited -and (-not $Rollback -or -not $HttpReadiness)) {throw 'Candidate exit fixture requires HTTP rollback rehearsal.'}
 if ($RepairFixture) {
  if (-not $Rollback -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {throw 'Disposable repair rollback CI required.'}
  $state=Join-Path $root 'repair-state'
  $control=Join-Path $state 'desktop-control'
  $repairName='repair-preparation-'+[guid]::NewGuid().ToString('N')
  $repair=Join-Path $state $repairName
  $oldRoot=Join-Path $root 'previous-build'
  $newRoot=Join-Path $root 'candidate-build'
  $runtime=Join-Path $root 'fixture-runtime'
  foreach ($dir in @($control,$repair,(Join-Path $oldRoot 'dist'),(Join-Path $newRoot 'dist'),(Join-Path $runtime 'uploads'),(Join-Path $runtime 'backups'))) {
   [void][IO.Directory]::CreateDirectory($dir)
  }
  [IO.File]::WriteAllText((Join-Path $oldRoot 'dist/server.cjs'),'previous fixture')
  [IO.File]::WriteAllText((Join-Path $newRoot 'dist/server.cjs'),'candidate fixture')
  [IO.File]::WriteAllText((Join-Path $runtime '.env.local'),'SYNTHETIC_FIXTURE=true')
  [IO.File]::WriteAllText((Join-Path $runtime 'uploads/sample.txt'),'synthetic upload')
  [IO.File]::WriteAllText((Join-Path $runtime 'backups/sample.txt'),'synthetic archive')
  $old=(Get-ArsPreparedFingerprint $oldRoot).digest
  $new=(Get-ArsPreparedFingerprint $newRoot).digest
  $storage=(Get-ArsPreparedFingerprint $runtime).digest
  $receipt=Join-Path $repair 'rollback-preparation.json'
  Write-New $receipt ([ordered]@{schema=1;kind='windows-repair-rollback-preparation';repairSpecificRollbackTested=$true;previousBuildDigest=$old;activationAllowed=$false;startupAllowed=$false;repairApplied=$false;rollbackAllowed=$false})
  $record=New-ArsRepairInterruptionRecord $repairName ((Get-FileHash -LiteralPath $receipt -Algorithm SHA256).Hash)
  Write-ArsRepairInterruption $control $record
  $marker=Join-Path $control 'repair-interrupted.json'
  $markerDigest=(Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash
 }
 # Start a real receipt-bound transaction in a private empty directory.
 $transaction=Join-Path $root 'transaction'
 [void][IO.Directory]::CreateDirectory($transaction)
 $sourceReceipt=Join-Path $root 'source-selection.json'
 Write-New $sourceReceipt ([ordered]@{schema=1;kind='windows-protected-release-selection';switchId=$id;selection=@{previousBuildDigest=$old;candidateDigest=$new;selectionVerified=$true};activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false;continuousExclusionVerified=$false})
 $selectionDigest=(Get-FileHash -LiteralPath $sourceReceipt -Algorithm SHA256).Hash
 $initial=Initialize-ArsAtomicSwitch $transaction $sourceReceipt $selectionDigest
 $fixtureRoot=$root
 $root=$transaction
 $journal=Join-Path $root 'runtime-switch-journal.json'
 $pointer=Join-Path $root 'runtime-active.json'
 $selectionPath=Join-Path $root 'release-selection.json'
 $script:phase=$initial.phase
 $script:sequence=$initial.sequence
 $script:lastDigest=$initial.digest
 if ((Get-FileHash -LiteralPath $selectionPath -Algorithm SHA256).Hash -cne $selectionDigest) {throw 'Source receipt was not copied exactly.'}
 $rejected=$false
 try {Initialize-ArsAtomicSwitch $root $sourceReceipt $selectionDigest|Out-Null} catch {$rejected=$true}
 if (-not $rejected -or (Read-ArsSwitchSnapshot $journal).digest -cne $script:lastDigest) {throw 'Duplicate transaction initialization accepted.'}
 # Test the same archive discovery function used by installed cancellation.
 $archiveFixture=Join-Path $fixtureRoot 'archive-review-fixture'
 $archiveControl=Join-Path $archiveFixture 'control'
 $archiveRecovery=Join-Path $archiveFixture 'recovery'
 $archiveId='1.2.3-'+[guid]::NewGuid().ToString('N')
 $archiveFolder=Join-Path $archiveRecovery $archiveId
 $archiveSwitch=[guid]::NewGuid().ToString('N')
 $archiveTransaction=Join-Path $archiveFolder ('switch-transaction-'+$archiveSwitch)
 try {
  foreach ($dir in @($archiveControl,$archiveFolder)) {[void][IO.Directory]::CreateDirectory($dir)}
  $intentFile=Join-Path $archiveControl 'runtime-switch-intent.json'
  Write-New $intentFile @{schema=1;kind='runtime-switch-intent';switchId=$archiveSwitch;observationOnly=$true;activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false;binding=@{recoveryId=$archiveId;previousBuildDigest=$old;candidateDigest=$new}}
  if (-not (Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery).canCancelPreparedIntent) {throw 'Intent-only cancellation review blocked.'}
  $archiveSource=Join-Path $archiveFolder ('release-selection-'+$archiveSwitch+'.json')
  Write-New $archiveSource @{schema=1;kind='windows-protected-release-selection';switchId=$archiveSwitch;intentDigest=(Get-FileHash -LiteralPath $intentFile).Hash;selection=@{previousBuildDigest=$old;candidateDigest=$new;selectionVerified=$true};activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false;continuousExclusionVerified=$false}
  if ((Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery).canCancelPreparedIntent) {throw 'Partial archive accepted for cancellation.'}
  $archiveDigest=(Get-FileHash -LiteralPath $archiveSource).Hash
  $partial=Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery
  if (-not $partial.canResumePreparation -or $partial.canCancelPreparedIntent -or $partial.preparationStage -cne 'directory-missing') {throw 'Selection-only preparation prefix not recognized.'}
  [void][IO.Directory]::CreateDirectory($archiveTransaction)
  Copy-Item -LiteralPath $archiveSource -Destination (Join-Path $archiveTransaction 'release-selection.json')
  $partial=Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery
  if (-not $partial.canResumePreparation -or $partial.preparationStage -cne 'receipt-only') {throw 'Receipt-only preparation prefix not recognized.'}
  Write-ArsSwitchNew (Join-Path $archiveTransaction 'runtime-active.json') ([ordered]@{schema=1;switchId=$archiveSwitch;digest=$old;selectionDigest=$archiveDigest;activationAllowed=$false})
  $partial=Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery
  if (-not $partial.canResumePreparation -or $partial.preparationStage -cne 'previous-pointer-only') {throw 'Previous pointer preparation prefix not recognized.'}
  $unknown=Join-Path $archiveTransaction 'runtime-switch-pending-fixture.json'
  Write-New $unknown @{schema=1}
  if ((Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery).canResumePreparation) {throw 'Unexpected pending evidence accepted.'}
  [IO.File]::Delete($unknown)
  $pointerBefore=(Get-FileHash -LiteralPath (Join-Path $archiveTransaction 'runtime-active.json')).Hash
  $archiveHead=Resume-ArsAtomicSwitchPreparation $archiveTransaction $archiveSource $archiveDigest
  if ((Get-FileHash -LiteralPath (Join-Path $archiveTransaction 'runtime-active.json')).Hash -cne $pointerBefore) {throw 'Preparation recovery replaced previous pointer.'}
  $archiveReview=Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery
  if (-not $archiveReview.canCancelPreparedIntent -or $archiveReview.journalDigest -cne $archiveHead.digest -or $archiveReview.startupAllowed) {throw 'Prepared archive verification failed.'}
  Set-ArsAtomicSwitchPointer $archiveTransaction $old $new $archiveHead.digest
  $interruptedArchive=Get-ArsArchivedSwitchReview $archiveControl $archiveRecovery
  if ($interruptedArchive.canCancelPreparedIntent) {throw 'Interrupted forward pointer accepted for cancellation.'}
  if ($interruptedArchive.interruptionBoundary -cne 'forward-pointer-replaced' -or $interruptedArchive.startupAllowed) {throw 'Interrupted forward pointer misclassified or allowed startup.'}
 } finally {Remove-Item -LiteralPath $archiveFixture -Recurse -Force}
 if ($RepairFixture) {
  $review=Read-ArsRepairInterruptionReview $state
  if ($review.startupAllowed -ne $false -or $review.markerRetained -ne $true) {throw 'Unsafe pre-switch repair state.'}
 }
 # Stale or unrelated coordinator state cannot replace a pointer.
 $beforeRejected=(Read-ArsSwitchSnapshot $pointer).digest
 $rejected=$false
 try {Set-ArsAtomicSwitchPointer $root $old $new ('0'*64)} catch {$rejected=$true}
 if (-not $rejected -or (Read-ArsSwitchSnapshot $pointer).digest -cne $beforeRejected) {throw 'Stale switch request accepted.'}
 $rejected=$false
 try {Set-ArsAtomicSwitchPointer $root $old ('c'*64) $script:lastDigest} catch {$rejected=$true}
 if (-not $rejected -or (Read-ArsSwitchSnapshot $pointer).digest -cne $beforeRejected) {throw 'Unrelated release accepted.'}
 # A maintenance incident inside the transaction invalidates the recognized
 # forward interruption. Reject advancement without changing any evidence.
 Select-Pointer $old $new 'runtime-previous.json'
 $incident=Join-Path $root 'runtime-activation-interrupted.json'
 Write-New $incident @{schema=1;activationAllowed=$false}
 $rejected=$false
 $incidentInventory=Get-ArsSwitchEvidenceInventory $root
 try {Record-Phase 'switched'} catch {$rejected=$true}
 if (-not $rejected -or (Get-ArsSwitchEvidenceInventory $root) -cne $incidentInventory) {throw 'Unknown forward boundary advanced or changed evidence.'}
 [IO.File]::Delete($incident)
 $interrupted=Get-ArsSwitchInspection $root
 if ($interrupted.state -cne 'pointer-conflict' -or $interrupted.interruptionBoundary -cne 'forward-pointer-replaced' -or $interrupted.startupAllowed -ne $false) {throw 'Interrupted transition not detected.'}
 # Simulate loss of volatile coordinator state.
 $script:phase=''
 $script:sequence=0
 $script:lastDigest=''
 Resume-FixtureBoundary $interrupted 'forward-pointer-replaced' 'switched'
 if ($HttpReadiness) {
  $candidateVersion=if ($Rollback -and -not $CandidateExited) {'9.9.9'} else {'1.0.1'}
  $candidateMode=if ($CandidateExited) {'exit-before-ready'} else {'normal'}
  $ready=Test-ReleaseReadiness $candidateVersion '1.0.1' $candidateMode
  if ($ready -eq [bool]$Rollback) {throw 'Unexpected candidate readiness result.'}
 }
 if ($Rollback) {
  Record-Phase 'rollback-required'
  Select-Pointer $new $old 'runtime-failed-candidate.json'
  $incident=Join-Path $root 'runtime-activation-interrupted.json'
  Write-New $incident @{schema=1;activationAllowed=$false}
  $rejected=$false
  $incidentInventory=Get-ArsSwitchEvidenceInventory $root
  try {Record-Phase 'rolled-back'} catch {$rejected=$true}
  if (-not $rejected -or (Get-ArsSwitchEvidenceInventory $root) -cne $incidentInventory) {throw 'Unknown rollback boundary advanced or changed evidence.'}
  [IO.File]::Delete($incident)
  $rollbackInterrupted=Get-ArsSwitchInspection $root
  if ($rollbackInterrupted.interruptionBoundary -cne 'rollback-pointer-replaced' -or $rollbackInterrupted.startupAllowed -ne $false -or $rollbackInterrupted.rollbackAllowed -ne $false) {throw 'Interrupted rollback boundary not detected.'}
  if ($RepairFixture) {
   $review=Read-ArsRepairInterruptionReview $state
   if ($review.startupAllowed -ne $false -or $review.rollbackReceiptMatched -ne $true) {throw 'Unsafe interrupted rollback review.'}
   $active=Get-Content -LiteralPath $pointer -Raw|ConvertFrom-Json
   if ($active.digest -cne $old) {throw 'Previous build pointer not restored.'}
  }
  if ($HttpReadiness) {
   $previousVersion=if ($FailedRollback) {'9.9.8'} else {'1.0.0'}
   $ready=Test-ReleaseReadiness $previousVersion '1.0.0'
   if ($ready -eq [bool]$FailedRollback) {throw 'Unexpected rollback readiness result.'}
  }
  if ($FailedRollback) {
   $script:phase=''
   $script:sequence=0
   $script:lastDigest=''
   Resume-FixtureBoundary $rollbackInterrupted 'rollback-pointer-replaced' 'manual-recovery-required'
   $failed=Get-ArsSwitchInspection $root
   if ($failed.state -cne 'manual-recovery-required' -or $failed.phase -cne 'manual-recovery-required' -or $failed.historyVerified -ne $true -or $failed.startupAllowed -ne $false) {throw 'Failed rollback evidence was not classified correctly.'}
   return
  }
  $script:phase=''
  $script:sequence=0
  $script:lastDigest=''
  Resume-FixtureBoundary $rollbackInterrupted 'rollback-pointer-replaced' 'rolled-back'
 } else {Record-Phase 'completed'}
 $final=Get-ArsSwitchInspection $root
 if ($final.state -cne 'switch-review-required' -or $final.startupAllowed -ne $false -or $final.historyVerified -ne $true) {throw 'Final review state invalid.'}
 # A writer holding the journal open must prevent a trusted inspection.
 $writer=[IO.File]::Open($journal,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read)
 try {
  $busy=Get-ArsSwitchInspection $root
  if ($busy.state -cne 'unreadable-or-invalid' -or $busy.startupAllowed -ne $false) {throw 'Busy journal was accepted.'}
 } finally {$writer.Dispose()}
 $afterWriter=Get-ArsSwitchInspection $root
 if ($afterWriter.historyVerified -ne $true) {throw 'Stable evidence not accepted.'}
 # Retained pointer evidence is part of the review, not just the journal.
 $retained=Join-Path $root 'runtime-previous.json'
 $original=[IO.File]::ReadAllBytes($retained)
 [IO.File]::AppendAllText($retained,' ')
 $changed=Get-ArsSwitchInspection $root
 if ($changed.historyVerified -ne $true -or $changed.evidenceInventory -ceq $final.evidenceInventory) {throw 'Retained evidence change not reflected in review.'}
 [IO.File]::WriteAllBytes($retained,$original)
 $restored=Get-ArsSwitchInspection $root
 if ($restored.evidenceInventory -cne $final.evidenceInventory) {throw 'Stable evidence inventory mismatch.'}
 $review=Confirm-ArsSwitchReview $root $final
 if ($review.reviewMatched -ne $true -or $review.startupAllowed -ne $false -or $review.activationAllowed -ne $false -or $review.rollbackAllowed -ne $false) {throw 'Stable read-only review failed.'}
 [IO.File]::AppendAllText($retained,' ')
 try {
  $stale=Confirm-ArsSwitchReview $root $final
  if ($stale.reviewMatched -ne $false -or $stale.startupAllowed -ne $false) {throw 'Stale operator review accepted.'}
 } finally {[IO.File]::WriteAllBytes($retained,$original)}
 # Reject a well-formed but unrelated retained pointer, not just changed bytes.
 $retainedRecord=Get-Content -LiteralPath $retained -Raw|ConvertFrom-Json
 $retainedRecord.switchId=[guid]::NewGuid().ToString('N')
 try {
  [IO.File]::WriteAllText($retained,($retainedRecord|ConvertTo-Json -Compress))
  $invalid=Get-ArsSwitchInspection $root
  if ($invalid.state -cne 'unreadable-or-invalid' -or $invalid.startupAllowed -ne $false) {throw 'Unrelated retained pointer accepted.'}
 } finally {[IO.File]::WriteAllBytes($retained,$original)}
 $missing=Join-Path $root 'temporary-retained-pointer.json'
 [IO.File]::Move($retained,$missing)
 try {
  $invalid=Get-ArsSwitchInspection $root
  if ($invalid.state -cne 'unreadable-or-invalid' -or $invalid.startupAllowed -ne $false) {throw 'Missing retained pointer accepted.'}
 } finally {[IO.File]::Move($missing,$retained)}
 # An unfinished transaction must not be classified as ordinary review.
 $pendingPath=Join-Path $root ('runtime-switch-pending-'+[guid]::NewGuid().ToString('N')+'.json')
 Write-New $pendingPath ([ordered]@{schema=1;switchId=$id;digest=$old;activationAllowed=$false})
 try {
  $pendingReview=Get-ArsSwitchInspection $root
  if ($pendingReview.state -cne 'pending-switch-evidence' -or $pendingReview.startupAllowed -ne $false -or $pendingReview.rollbackAllowed -ne $false) {throw 'Unfinished transaction misclassified.'}
  $stale=Confirm-ArsSwitchReview $root $final
  if ($stale.reviewMatched -ne $false) {throw 'Pending transaction did not invalidate earlier review.'}
  if (-not [IO.File]::Exists($pendingPath)) {throw 'Read-only review removed pending evidence.'}
 } finally {[IO.File]::Delete($pendingPath)}
 # Verify the new recovery-tool review against disposable scripts and intent.
 $toolRoot=Join-Path $root 'recovery-tools-test'
 [void][IO.Directory]::CreateDirectory($toolRoot)
 $tool=Join-Path $toolRoot 'helper.ps1'
 [IO.File]::WriteAllText($tool,'original')
 $trustPath=Join-Path $root 'runtime-switch-intent.json'
 try {
  Write-New $trustPath ([ordered]@{schema=1;kind='runtime-switch-intent';switchId=$id;observationOnly=$true;activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false;binding=@{previousRecoveryToolsDigest=(Get-ArsRecoveryToolsFingerprint $toolRoot)}})
  $trust=Get-ArsRecoveryTrustReview $root $toolRoot
  if (-not $trust.toolsMatched -or $trust.startupAllowed -or $trust.rollbackAllowed) {throw 'Recovery trust review failed.'}
  $combined=Get-ArsSwitchInspection $root
  $check=Confirm-ArsRecoveryEvidenceReview $root $toolRoot $combined $trust
  if (-not $check.reviewMatched -or -not $check.toolsMatched -or $check.startupAllowed) {throw 'Combined recovery evidence review failed.'}
  [IO.File]::AppendAllText($tool,'changed')
  if ((Get-ArsRecoveryTrustReview $root $toolRoot).toolsMatched) {throw 'Changed recovery tool accepted.'}
  if ((Confirm-ArsRecoveryEvidenceReview $root $toolRoot $combined $trust).reviewMatched) {throw 'Stale tool review accepted.'}
  [IO.File]::WriteAllText($tool,'original')
  [IO.File]::AppendAllText($trustPath,' ')
  if ((Confirm-ArsRecoveryEvidenceReview $root $toolRoot $combined $trust).reviewMatched) {throw 'Stale intent review accepted.'}
  # An intent-only review must not accept new maintenance evidence or an
  # invalid journal simply because the local scripts still match.
  $intentOnly=Join-Path $toolRoot 'intent-only'
  [void][IO.Directory]::CreateDirectory($intentOnly)
  $isolatedScripts=Join-Path $intentOnly 'scripts'
  [void][IO.Directory]::CreateDirectory($isolatedScripts)
  [IO.File]::WriteAllText((Join-Path $isolatedScripts 'helper.ps1'),'original')
  $isolatedControl=Join-Path $intentOnly 'control'
  [void][IO.Directory]::CreateDirectory($isolatedControl)
  Write-New (Join-Path $isolatedControl 'runtime-switch-intent.json') ([ordered]@{schema=1;kind='runtime-switch-intent';switchId=$id;observationOnly=$true;activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false;binding=@{previousRecoveryToolsDigest=(Get-ArsRecoveryToolsFingerprint $isolatedScripts)}})
  $only=Get-ArsSwitchInspection $isolatedControl
  $onlyTrust=Get-ArsRecoveryTrustReview $isolatedControl $isolatedScripts
  if (-not (Confirm-ArsRecoveryEvidenceReview $isolatedControl $isolatedScripts $only $onlyTrust).reviewMatched) {throw 'Stable intent-only review failed.'}
  Write-New (Join-Path $isolatedControl 'maintenance.json') @{schema=1;activationAllowed=$false}
  if ((Confirm-ArsRecoveryEvidenceReview $isolatedControl $isolatedScripts $only $onlyTrust).reviewMatched) {throw 'Changed intent-only inventory accepted.'}
 } finally {
  [IO.File]::Delete($trustPath)
  Remove-Item -LiteralPath $toolRoot -Recurse -Force
 }
 # The native pointer chain must remain bound to exact receipt bytes.
 $selectionBytes=[IO.File]::ReadAllBytes($selectionPath)
 try {
  [IO.File]::AppendAllText($selectionPath,' ')
  $invalid=Get-ArsSwitchInspection $root
  if ($invalid.state -cne 'unreadable-or-invalid' -or $invalid.startupAllowed -ne $false) {throw 'Changed release selection accepted.'}
 } finally {[IO.File]::WriteAllBytes($selectionPath,$selectionBytes)}
 if ((Get-ArsSwitchInspection $root).historyVerified -ne $true) {throw 'Restored release selection rejected.'}
 $historyVerified=$true
 for ($n=2;$n -le $script:sequence;$n++) {
  $before=Join-Path $root ('journal-history-{0:D4}.json' -f ($n-1))
  $after=if ($n -eq $script:sequence) {$journal} else {Join-Path $root ('journal-history-{0:D4}.json' -f $n)}
  $entry=Get-Content -LiteralPath $after -Raw | ConvertFrom-Json
  if ($entry.previousJournalDigest -cne (Get-FileHash -LiteralPath $before -Algorithm SHA256).Hash) {$historyVerified=$false}
 }
 if (-not $historyVerified) {throw 'Journal chain mismatch.'}
 if ($RepairFixture) {
  if ((Get-ArsPreparedFingerprint $oldRoot).digest -cne $old -or (Get-ArsPreparedFingerprint $newRoot).digest -cne $new -or (Get-ArsPreparedFingerprint $runtime).digest -cne $storage -or (Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash -cne $markerDigest) {throw 'Repair fixture files or marker changed.'}
  $review=Read-ArsRepairInterruptionReview $state
  if ($review.startupAllowed -ne $false -or $review.recoveryAllowed -ne $false) {throw 'Unexpected recovery authorization.'}
  [IO.File]::AppendAllText($receipt,' ')
  $blocked=$false
  try {Read-ArsRepairInterruptionReview $state|Out-Null} catch {$blocked=$true}
  if (-not $blocked -or (Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash -cne $markerDigest) {throw 'Tampered rollback evidence accepted or marker lost.'}
 }
 [ordered]@{schema=1;phase=$script:phase;sequence=$script:sequence;historyVerified=$true;interruptedSwitchDetected=$true;activationAllowed=$false;startupAllowed=$false;rollbackAllowed=$false} | ConvertTo-Json
} finally {
 # Remove only files in the newly created disposable fixture.
 if ($fixtureRoot) {$root=$fixtureRoot}
 $transaction=Join-Path $root 'transaction'
 if ([IO.Directory]::Exists($transaction)) {Remove-Item -LiteralPath $transaction -Recurse -Force}
 foreach ($file in @(Get-ChildItem -LiteralPath $root -File -Force)) {[IO.File]::Delete($file.FullName)}
 if ($RepairFixture) {
  foreach ($name in @('repair-state','previous-build','candidate-build','fixture-runtime')) {
   $dir=Join-Path $root $name
   if ([IO.Directory]::Exists($dir)) {Remove-Item -LiteralPath $dir -Recurse -Force}
  }
 }
 [IO.Directory]::Delete($root)
}
