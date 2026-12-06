# Internal native pointer transaction primitives. No startup or activation grant.
# Callers must hold the launcher mutex and independently establish database protection.
. (Join-Path $PSScriptRoot 'windows-switch-inspection.ps1')
function Write-ArsSwitchNew([string]$Path,$Value) {
 $utf8=New-Object Text.UTF8Encoding($false)
 $bytes=$utf8.GetBytes(($Value|ConvertTo-Json -Compress -Depth 8))
 $file=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try {$file.Write($bytes,0,$bytes.Length);$file.Flush($true)} finally {$file.Dispose()}
}
function Assert-ArsSwitchDirectory([string]$Control) {
 $cursor=[IO.Path]::GetFullPath($Control)
 while ($cursor) {
  $item=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
  if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid switch directory.'}
  $cursor=Split-Path -Parent $cursor
 }
}
function Add-ArsAtomicSwitchPhase([string]$Control,[string]$SwitchId,[string]$Previous,[string]$Candidate,[string]$SelectionDigest,[string]$ExpectedPhase,[int]$ExpectedSequence,[string]$ExpectedHash,[string]$Next) {
 Assert-ArsSwitchDirectory $Control
 $allowed=@{''=@('prepared');prepared=@('switched');switched=@('completed','rollback-required');'rollback-required'=@('rolled-back','manual-recovery-required')}
 if ($SwitchId -cnotmatch '^[a-f0-9]{32}$' -or $Previous -cnotmatch '^[a-f0-9]{64}$' -or $Candidate -cnotmatch '^[a-f0-9]{64}$' -or $Previous -ceq $Candidate -or $SelectionDigest -cnotmatch '^[A-F0-9]{64}$' -or -not $allowed.ContainsKey($ExpectedPhase) -or $Next -cnotin $allowed[$ExpectedPhase]) {throw 'Invalid switch transition.'}
 $journal=Join-Path $Control 'runtime-switch-journal.json'
 $pointer=Read-ArsSwitchSnapshot (Join-Path $Control 'runtime-active.json')
 $selection=Read-ArsSwitchSnapshot (Join-Path $Control 'release-selection.json')
 if ($selection.digest -cne $SelectionDigest -or $selection.record.switchId -cne $SwitchId -or $selection.record.selection.previousBuildDigest -cne $Previous -or $selection.record.selection.candidateDigest -cne $Candidate -or $selection.record.activationAllowed -isnot [bool] -or $selection.record.activationAllowed -or $pointer.record.switchId -cne $SwitchId -or $pointer.record.selectionDigest -cne $SelectionDigest -or $pointer.record.activationAllowed -isnot [bool] -or $pointer.record.activationAllowed) {throw 'Switch receipt or pointer binding mismatch.'}
 if ($selection.record.schema -ne 1 -or $selection.record.kind -cne 'windows-protected-release-selection' -or $selection.record.selection.selectionVerified -isnot [bool] -or -not $selection.record.selection.selectionVerified) {throw 'Unverified selection receipt.'}
 foreach ($flag in @('activationAllowed','startupAllowed','rollbackAllowed','continuousExclusionVerified')) {
  if ($selection.record.$flag -isnot [bool] -or $selection.record.$flag) {throw 'Unexpected selection authorization.'}
 }
 $wanted=if ($Next -cin @('prepared','rolled-back','manual-recovery-required')) {$Previous} else {$Candidate}
 if ($pointer.record.digest -cne $wanted) {throw 'Unexpected pointer for transition.'}
 if (@(Get-ChildItem -LiteralPath $Control -Force | Where-Object {$_.Name -like 'runtime-switch-pending-*'}).Count) {throw 'Unresolved pending switch evidence.'}
 if ($ExpectedSequence -eq 0) {
  if ($ExpectedPhase -cne '' -or $ExpectedHash -cne '' -or (Test-Path -LiteralPath $journal)) {throw 'Initial switch already exists.'}
 } else {
  $inspection=Get-ArsSwitchInspection $Control
  $head=Read-ArsSwitchSnapshot $journal
  if ($inspection.historyVerified -ne $true -or $inspection.state -cnotin @('switch-review-required','pointer-conflict') -or $inspection.phase -cne $ExpectedPhase -or $head.digest -cne $ExpectedHash -or $head.record.sequence -ne $ExpectedSequence -or $head.record.switchId -cne $SwitchId -or $head.record.selectionDigest -cne $SelectionDigest -or $head.record.previousDigest -cne $Previous -or $head.record.candidateDigest -cne $Candidate) {throw 'Stale switch journal.'}
  # Advance only from the exact recognized durable pointer boundary.
  # A generic pointer conflict is not recoverable transaction evidence.
  if ($Next -ceq 'switched') {
   if ($inspection.state -cne 'pointer-conflict' -or $inspection.interruptionBoundary -cne 'forward-pointer-replaced') {throw 'Unrecognized forward switch boundary.'}
  } elseif ($Next -cin @('rolled-back','manual-recovery-required')) {
   if ($inspection.state -cne 'switch-review-required' -or $inspection.interruptionBoundary -cne 'rollback-pointer-replaced') {throw 'Unrecognized rollback boundary.'}
  } elseif ($inspection.state -cne 'switch-review-required' -or $inspection.interruptionBoundary -cne 'none') {throw 'Unrecognized switch state.'}
  if ((Get-ArsSwitchEvidenceInventory $Control) -cne $inspection.evidenceInventory) {throw 'Switch evidence changed before journal advancement.'}
 }
 $number=$ExpectedSequence+1
 $record=[ordered]@{schema=1;switchId=$SwitchId;previousDigest=$Previous;candidateDigest=$Candidate;phase=$Next;sequence=$number;previousJournalDigest=$ExpectedHash;selectionDigest=$SelectionDigest;activationAllowed=$false}
 $pending=Join-Path $Control ('runtime-switch-pending-'+[guid]::NewGuid().ToString('N')+'.json')
 Write-ArsSwitchNew $pending $record
 if ($number -eq 1) {[IO.File]::Move($pending,$journal)}
 else {
  $history=Join-Path $Control ('journal-history-{0:D4}.json' -f $ExpectedSequence)
  if (Test-Path -LiteralPath $history) {throw 'History already exists.'}
  if ((Read-ArsSwitchSnapshot $journal).digest -cne $ExpectedHash) {throw 'Journal changed before replacement.'}
  [IO.File]::Replace($pending,$journal,$history)
  if ((Read-ArsSwitchSnapshot $history).digest -cne $ExpectedHash) {throw 'Previous journal mismatch.'}
 }
 $after=Get-ArsSwitchInspection $Control
 if ($after.historyVerified -ne $true -or $after.phase -cne $Next) {throw 'Committed switch phase requires recovery.'}
 [pscustomobject]@{phase=$Next;sequence=$number;digest=(Read-ArsSwitchSnapshot $journal).digest}
}
function Set-ArsAtomicSwitchPointer([string]$Control,[string]$Expected,[string]$Next,[string]$ExpectedJournalDigest) {
 Assert-ArsSwitchDirectory $Control
 $inspection=Get-ArsSwitchInspection $Control
 $journal=Read-ArsSwitchSnapshot (Join-Path $Control 'runtime-switch-journal.json')
 $j=$journal.record
 if ($inspection.historyVerified -ne $true -or $inspection.state -cne 'switch-review-required' -or $inspection.interruptionBoundary -cne 'none' -or $journal.digest -cne $ExpectedJournalDigest -or $j.selectionDigest -cnotmatch '^[A-F0-9]{64}$') {throw 'Verified receipt-bound journal required.'}
 if ($j.phase -ceq 'prepared' -and $Expected -ceq $j.previousDigest -and $Next -ceq $j.candidateDigest) {$retained='runtime-previous.json'}
 elseif ($j.phase -ceq 'rollback-required' -and $Expected -ceq $j.candidateDigest -and $Next -ceq $j.previousDigest) {$retained='runtime-failed-candidate.json'}
 else {throw 'Invalid pointer transition.'}
 $path=Join-Path $Control 'runtime-active.json'
 $current=Read-ArsSwitchSnapshot $path
 if ($current.record.digest -cne $Expected -or $current.record.switchId -cne $j.switchId -or $current.record.selectionDigest -cne $j.selectionDigest) {throw 'Unexpected pointer.'}
 $archive=Join-Path $Control $retained
 if (Test-Path -LiteralPath $archive) {throw 'Retained pointer already exists.'}
 $pending=Join-Path $Control ('runtime-switch-pending-'+[guid]::NewGuid().ToString('N')+'.json')
 Write-ArsSwitchNew $pending ([ordered]@{schema=1;switchId=$j.switchId;digest=$Next;selectionDigest=$j.selectionDigest;activationAllowed=$false})
 if ((Read-ArsSwitchSnapshot $path).digest -cne $current.digest -or (Read-ArsSwitchSnapshot (Join-Path $Control 'runtime-switch-journal.json')).digest -cne $ExpectedJournalDigest) {throw 'Switch evidence changed before pointer replacement.'}
 # The newly flushed pending file must be the only change to the reviewed evidence.
 $reviewed=$inspection.evidenceInventory|ConvertFrom-Json
 $actual=Get-ArsSwitchEvidenceInventory $Control|ConvertFrom-Json
 $pendingName=Split-Path -Leaf $pending
 if (@($actual.PSObject.Properties).Count -ne (@($reviewed.PSObject.Properties).Count+1)) {throw 'Switch inventory changed before pointer replacement.'}
 foreach ($property in $reviewed.PSObject.Properties) {
  if ($actual.($property.Name) -cne $property.Value) {throw 'Switch inventory changed before pointer replacement.'}
 }
 if ($actual.$pendingName -cne (Read-ArsSwitchSnapshot $pending).digest) {throw 'Pending pointer evidence changed.'}
 [IO.File]::Replace($pending,$path,$archive)
 if ((Read-ArsSwitchSnapshot $archive).digest -cne $current.digest -or (Read-ArsSwitchSnapshot $path).record.digest -cne $Next) {throw 'Pointer replacement requires recovery.'}
}

# Start a durable transaction from the exact receipt bytes, not regenerated
# JSON. The caller owns the directory and protection scope. No live startup.
function Initialize-ArsAtomicSwitch([string]$Control,[string]$ReceiptPath,[string]$ReceiptDigest) {
 Assert-ArsSwitchDirectory $Control
 Assert-ArsSwitchDirectory (Split-Path -Parent $ReceiptPath)
 if ($ReceiptDigest -cnotmatch '^[A-F0-9]{64}$') {throw 'Invalid receipt digest.'}
 if (@(Get-ChildItem -LiteralPath $Control -Force -ErrorAction Stop).Count -ne 0) {throw 'Switch transaction directory is not empty.'}
 $receipt=Read-ArsSwitchSnapshot $ReceiptPath
 $r=$receipt.record
 if ($receipt.digest -cne $ReceiptDigest -or $r.schema -ne 1 -or $r.kind -cne 'windows-protected-release-selection' -or $r.switchId -cnotmatch '^[a-f0-9]{32}$' -or $r.selection.selectionVerified -isnot [bool] -or -not $r.selection.selectionVerified -or $r.selection.previousBuildDigest -cnotmatch '^[a-f0-9]{64}$' -or $r.selection.candidateDigest -cnotmatch '^[a-f0-9]{64}$' -or $r.selection.previousBuildDigest -ceq $r.selection.candidateDigest) {throw 'Invalid release selection receipt.'}
 foreach ($flag in @('activationAllowed','startupAllowed','rollbackAllowed','continuousExclusionVerified')) {
  if ($r.$flag -isnot [bool] -or $r.$flag) {throw 'Unexpected activation authorization.'}
 }
 $bytes=[IO.File]::ReadAllBytes($ReceiptPath)
 $sha=[Security.Cryptography.SHA256]::Create()
 try {$digest=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','')} finally {$sha.Dispose()}
 if ($digest -cne $ReceiptDigest -or (Read-ArsSwitchSnapshot $ReceiptPath).digest -cne $ReceiptDigest) {throw 'Selection receipt changed.'}
 $target=Join-Path $Control 'release-selection.json'
 $file=[IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try {$file.Write($bytes,0,$bytes.Length);$file.Flush($true)} finally {$file.Dispose()}
 if ((Read-ArsSwitchSnapshot $target).digest -cne $ReceiptDigest) {throw 'Copied selection receipt mismatch.'}
 Write-ArsSwitchNew (Join-Path $Control 'runtime-active.json') ([ordered]@{schema=1;switchId=$r.switchId;digest=$r.selection.previousBuildDigest;selectionDigest=$ReceiptDigest;activationAllowed=$false})
 Add-ArsAtomicSwitchPhase $Control $r.switchId $r.selection.previousBuildDigest $r.selection.candidateDigest $ReceiptDigest '' 0 '' 'prepared'
}


# Finish only a recognized pre-switch crash prefix; never replace existing
# evidence or select the candidate. Caller retains mutex and DB protection.
function Resume-ArsAtomicSwitchPreparation([string]$Control,[string]$ReceiptPath,[string]$ReceiptDigest) {
 Assert-ArsSwitchDirectory (Split-Path -Parent $ReceiptPath)
 $receipt=Read-ArsSwitchSnapshot $ReceiptPath
 if ($receipt.digest -cne $ReceiptDigest) {throw 'Selection receipt changed.'}
 $prefix=Get-ArsPartialSwitchPreparation $Control $receipt
 if (-not $prefix.matched) {throw 'Unrecognized interrupted preparation.'}
 if ($prefix.stage -ceq 'directory-missing') {[void][IO.Directory]::CreateDirectory($Control)}
 Assert-ArsSwitchDirectory $Control
 $again=Get-ArsPartialSwitchPreparation $Control $receipt
 $expected=if ($prefix.stage -ceq 'directory-missing') {'empty'} else {$prefix.stage}
 if (-not $again.matched -or $again.stage -cne $expected) {throw 'Preparation prefix changed.'}
 if ($again.stage -ceq 'empty') {return (Initialize-ArsAtomicSwitch $Control $ReceiptPath $ReceiptDigest)}
 $r=$receipt.record
 if ($again.stage -ceq 'receipt-only') {
  Write-ArsSwitchNew (Join-Path $Control 'runtime-active.json') ([ordered]@{schema=1;switchId=$r.switchId;digest=$r.selection.previousBuildDigest;selectionDigest=$ReceiptDigest;activationAllowed=$false})
 }
 $last=Get-ArsPartialSwitchPreparation $Control $receipt
 if (-not $last.matched -or $last.stage -cne 'previous-pointer-only' -or (Read-ArsSwitchSnapshot $ReceiptPath).digest -cne $ReceiptDigest) {throw 'Interrupted preparation changed.'}
 Add-ArsAtomicSwitchPhase $Control $r.switchId $r.selection.previousBuildDigest $r.selection.candidateDigest $ReceiptDigest '' 0 '' 'prepared'
}
