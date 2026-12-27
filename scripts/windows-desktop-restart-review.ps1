# The ordinary launcher holds its named mutex throughout this review.
# A proven earlier boot and settled session, or a same-boot session whose
# process is absent and whose checkpoint proves idle/drained, may be reviewed.
# No incident is cleared. Database exclusion is required in either case.
function Get-ArsDesktopBootTicks {
 $os=@(Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop)
 if ($os.Count -ne 1 -or $os[0].LastBootUpTime -isnot [DateTime]) {throw 'Windows startup time unavailable.'}
 return $os[0].LastBootUpTime.ToUniversalTime().Ticks
}
function Assert-ArsPreviousDesktopBoot($Record,[long]$BootTicks) {
 if ($Record.schema -ne 1 -or ($Record.pid -isnot [int] -and $Record.pid -isnot [long]) -or $Record.pid -lt 1 -or $Record.pid -gt [int]::MaxValue -or $Record.startedUtc -isnot [string] -or $Record.startedUtc -cnotmatch '^[1-9][0-9]{0,18}$' -or $Record.pipe -cnotmatch '^ars-pos-[a-f0-9]{32}$') {throw 'Invalid previous desktop control record.'}
 $ticks=0L
 if (-not [long]::TryParse($Record.startedUtc,[ref]$ticks) -or $ticks -lt 1 -or $ticks -ge $BootTicks -or $BootTicks -gt [DateTime]::UtcNow.Ticks) {throw 'Previous desktop session is not from a verified earlier Windows boot.'}
 $old=Get-Process -Id ([int]$Record.pid) -ErrorAction SilentlyContinue
 if ($old -and $old.StartTime.ToUniversalTime().Ticks -lt $BootTicks) {throw 'Previous desktop process cannot be excluded.'}
 $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object LocalPort -eq 3000)
 if ($listeners.Count) {throw 'Another POS listener exists. No desktop recovery was performed.'}
}
# A same-boot restart is narrower than reboot recovery. Even a reused PID
# is refused. The protected database reviewer must separately prove settlement.
function Assert-ArsSameBootDrainedProcessAbsent($Record,[long]$BootTicks) {
 if ($Record.schema -ne 1 -or ($Record.pid -isnot [int] -and $Record.pid -isnot [long]) -or $Record.pid -lt 1 -or $Record.pid -gt [int]::MaxValue -or $Record.startedUtc -isnot [string] -or $Record.startedUtc -cnotmatch '^[1-9][0-9]{0,18}$' -or $Record.pipe -cnotmatch '^ars-pos-[a-f0-9]{32}$') {throw 'Invalid previous desktop control record.'}
 $ticks=0L
 if (-not [long]::TryParse($Record.startedUtc,[ref]$ticks) -or $ticks -lt $BootTicks -or $ticks -gt [DateTime]::UtcNow.Ticks -or $BootTicks -gt [DateTime]::UtcNow.Ticks) {throw 'Invalid same-boot session identity.'}
 $processes=@(Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId = '+[int]$Record.pid) -ErrorAction Stop)
 if ($processes.Count -ne 0) {throw 'Previous process identity is still present. No recovery was performed.'}
 $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object LocalPort -eq 3000)
 if ($listeners.Count) {throw 'Another POS listener exists. No desktop recovery was performed.'}
}
# Only permission to re-enter protected review, never permission to start billing.
function Test-ArsVanishedDesktopListener($Record,[string]$RecordPath,[string]$Digest,[string]$Project,[int]$ExpectedPid) {
 try {
  if ($ExpectedPid -lt 1 -or $Record.schema -ne 1 -or $Record.pid -ne $ExpectedPid -or $Record.project -ine $Project -or $Record.startedUtc -isnot [string] -or $Record.startedUtc -cnotmatch '^[1-9][0-9]{0,18}$' -or $Record.pipe -cnotmatch '^ars-pos-[a-f0-9]{32}$' -or $Digest -cnotmatch '^[A-F0-9]{64}$') {return $false}
  $file=Get-Item -LiteralPath $RecordPath -Force -ErrorAction Stop
  if ($file.PSIsContainer -or $file.Length -lt 1 -or $file.Length -gt 8192 -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $RecordPath -Algorithm SHA256 -ErrorAction Stop).Hash -cne $Digest) {return $false}
  $old=@(Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId = '+$ExpectedPid) -ErrorAction Stop)
  $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq 3000)
  return ($old.Count -eq 0 -and $listeners.Count -eq 0 -and (Get-FileHash -LiteralPath $RecordPath -Algorithm SHA256 -ErrorAction Stop).Hash -ceq $Digest)
 } catch {return $false}
}
# Accept only the same exact successful protected review envelope. The
# ordinary idle path is NOT the writer-loss incident closure path.
function Assert-ArsSameBootSettledReview($Review,$Record,[long]$BootTicks) {
 if ($Review.phase -cne 'drained' -and $Review.phase -cne 'idle') {throw 'Same-boot session is not proven settled. Incident review remains required.'}
 if ($Review.databaseVerified -isnot [bool] -or -not $Review.databaseVerified -or $Review.activationAllowed -isnot [bool] -or $Review.activationAllowed -or $Review.pid -ne $Record.pid -or $Review.startedUtc -cne $Record.startedUtc) {throw 'Same-boot review identity or database proof is invalid.'}
 Assert-ArsSameBootDrainedProcessAbsent $Record $BootTicks
}
function Complete-ArsVerifiedDesktopRestart([string]$Project,[string]$State,[string]$Version,[switch]$Managed) {
 $ErrorActionPreference='Stop'
 $control=Join-Path $State 'desktop-control'
 $recordPath=Join-Path $control 'instance.json'
 . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
 foreach ($p in @($Project,$State,$control,$recordPath)) {Assert-ArsPlainPath $p}
 $item=Get-Item -LiteralPath $recordPath -Force
 if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 8192) {throw 'Invalid previous desktop control record.'}
 $digest=(Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant()
 $record=Get-Content -LiteralPath $recordPath -Raw|ConvertFrom-Json
 if ($record.project -ine $Project) {throw 'Previous desktop session belongs to another installation.'}
 $boot=Get-ArsDesktopBootTicks
 $started=0L
 if ($record.startedUtc -isnot [string] -or -not [long]::TryParse($record.startedUtc,[ref]$started) -or $started -lt 1) {throw 'Invalid previous desktop timestamp.'}
 $sameBoot=$started -ge $boot
 if ($sameBoot) {Assert-ArsSameBootDrainedProcessAbsent $record $boot}
 else {Assert-ArsPreviousDesktopBoot $record $boot}
 $registeredProject=$Project
 $reviewEntry=Join-Path $PSScriptRoot 'windows-desktop-restart-review.mjs'
 $reviewKind='windows-desktop-restart-review'
 $selectionPath=Join-Path $control 'installed-selected-release.json'
 $operationalPath=Join-Path $control 'installed-operational-release.json'
 if ($Managed) {
  $registration=Join-Path $State 'runtime-registration.json'
  foreach ($p in @($registration,$selectionPath,$operationalPath)) {Assert-ArsPlainPath $p}
  $registeredProject=(Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json).project
  $pointer=Get-Content -LiteralPath $selectionPath -Raw|ConvertFrom-Json
  $receipt=Get-Content -LiteralPath $operationalPath -Raw|ConvertFrom-Json
  $selectionDigest=(Get-FileHash -LiteralPath $selectionPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $operationalDigest=(Get-FileHash -LiteralPath $operationalPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($pointer.project -ine $Project -or $pointer.version -cne $Version -or $receipt.release.project -ine $Project -or $receipt.release.version -cne $Version -or $receipt.release.digest -cne $pointer.digest -or $receipt.release.serverDigest -cne $pointer.serverDigest) {throw 'Managed selection mismatch.'}
  # Use the already registered launcher toolkit to authenticate candidate source
  # and locally prepared build before executing the selected reviewer.
  $null=Get-ArsRegisteredPermanentRuntime $registeredProject $State
  . (Join-Path $PSScriptRoot 'windows-installed-release-review.ps1')
  $verified=Get-ArsInstalledReleaseReview $Project $Version 'previous' $State
  if ($verified.digest -cne $pointer.digest -or $verified.serverDigest -cne $pointer.serverDigest -or $verified.activationAllowed -ne $false) {throw 'Selected release signature or build mismatch.'}
  $reviewEntry=Join-Path $Project 'scripts\windows-managed-desktop-restart-review.mjs'
  Assert-ArsPlainPath $reviewEntry
  $reviewEntryDigest=(Get-FileHash -LiteralPath $reviewEntry -Algorithm SHA256).Hash
  $reviewKind='windows-managed-desktop-restart-review'
 }
 $runtime=Get-ArsRegisteredPermanentRuntime $registeredProject $State
 if ($env:ARS_RUNTIME_ROOT -ine $runtime) {throw 'Desktop restart runtime mapping changed.'}
 $name='session-checkpoint-'+$record.pipe.Substring(8)+'.json'
 $checkpoint=Join-Path $control $name
 $primaryCheckpoint=$checkpoint
 # A missing primary may have an independently flushed settled copy.
 # The signed reviewer rechecks its phase, identity and exclusive database
 # ownership. Never prefer the reserve over an existing or damaged primary.
 if (-not (Test-Path -LiteralPath $primaryCheckpoint) -and (Test-Path -LiteralPath ($primaryCheckpoint+'.reserve') -PathType Leaf)) {
   $name+='.reserve'
   $checkpoint=Join-Path $control $name
 }
 if (-not (Test-Path -LiteralPath $checkpoint -PathType Leaf)) {
   $failure=[InvalidOperationException]::new('Previous session has no durable shutdown checkpoint. Retain its control record for support review. Reference ARS-DESKTOP-CHECKPOINT-MISSING.')
   $failure.Data['ArsDesktopRestartBlockedCode']='ARS-DESKTOP-CHECKPOINT-MISSING'
   throw $failure
 }
 Assert-ArsPlainPath $checkpoint
 $checkpointDigest=(Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant()
 $savedPreference=$ErrorActionPreference
 try {
  $ErrorActionPreference='Continue'
  $PSNativeCommandUseErrorActionPreference=$false
  $reviewNode=Resolve-ArsPlainNodeExecutable
  $raw=@(& $reviewNode $reviewEntry $Version 2>$null)
  $exitCode=$LASTEXITCODE
 } finally {$ErrorActionPreference=$savedPreference}
 if ($exitCode -ne 0 -and $raw.Count -eq 1) {
  $blocked=$null
  try {$blocked=$raw[0]|ConvertFrom-Json -ErrorAction Stop} catch {}
  if ($blocked.schema -eq 1 -and $blocked.kind -ceq 'windows-desktop-restart-blocked' -and $blocked.code -cin @('ARS-DESKTOP-CHECKPOINT-BUSY','ARS-DESKTOP-COMMIT-INTENT') -and $blocked.startupAllowed -is [bool] -and -not $blocked.startupAllowed) {
   $message='ARS could not verify completion of the previous session. Your database and recovery records are retained. Open Maintenance Center for review. Reference: '+$blocked.code+'.'
   $o=$blocked.observation
   if ($o.schema -eq 1 -and $o.kind -ceq 'windows-desktop-blocked-observation' -and $o.recordDigest -ceq $digest -and $o.checkpointDigest -ceq $checkpointDigest -and $o.databaseVerified -eq $true -and $o.startupAllowed -is [bool] -and -not $o.startupAllowed -and $o.recoveryAllowed -is [bool] -and -not $o.recoveryAllowed -and $o.automaticReplayAllowed -is [bool] -and -not $o.automaticReplayAllowed) {
    $message+="`r`nDatabase identity and exclusive access verified. Retained commit records: $($o.intentCount). Committed: $($o.counts.committed); rolled back: $($o.counts.aborted); unknown: $($o.counts.unknown); in progress: $($o.counts.inProgress). This does not verify the full previous session."
   }
   $failure=New-Object System.InvalidOperationException($message)
   $failure.Data['ArsDesktopRestartBlockedCode']=$blocked.code
   throw $failure
  }
 }
 if ($exitCode -ne 0 -or $raw.Count -ne 1) {throw 'Previous desktop session or registered database could not be verified. Recovery evidence retained.'}
 $review=$raw[0]|ConvertFrom-Json
 if ($review.schema -ne 1 -or $review.kind -cne $reviewKind -or $review.recordDigest -cne $digest -or $review.checkpointDigest -cne $checkpointDigest -or $review.checkpointName -cne $name -or $review.pid -ne $record.pid -or $review.startedUtc -cne $record.startedUtc -or $review.phase -cnotin @('idle','drained') -or $review.databaseVerified -ne $true -or $review.activationAllowed -ne $false) {throw 'Previous desktop review binding mismatch.'}
 if ((Get-ArsDesktopBootTicks) -ne $boot) {throw 'Windows boot observation changed.'}
 if ($sameBoot) {
  Assert-ArsSameBootSettledReview $review $record $boot
 } else {Assert-ArsPreviousDesktopBoot $record $boot}
 foreach ($p in @($recordPath,$checkpoint)) {Assert-ArsPlainPath $p}
 if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest -or (Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant() -cne $checkpointDigest -or (Get-ArsRegisteredPermanentRuntime $registeredProject $State) -ine $runtime) {throw 'Previous desktop review evidence changed.'}
 if ($Managed) {
  if ($review.selectionDigest -cne $selectionDigest -or $review.operationalReceiptDigest -cne $operationalDigest -or $review.releaseDigest -cne $verified.digest -or $review.serverDigest -cne $verified.serverDigest -or (Get-FileHash -LiteralPath $selectionPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $selectionDigest -or (Get-FileHash -LiteralPath $operationalPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $operationalDigest -or (Get-FileHash -LiteralPath $reviewEntry -Algorithm SHA256).Hash -cne $reviewEntryDigest) {throw 'Managed restart evidence changed.'}
 }
 # The review took the actual PostgreSQL gate/writer/fence and observed
 # no other clients. The new server independently reacquires its own
 # locks and rechecks all ordinary startup/incident guards before writes.
 # Commit-intent evidence can never be retired by this path. Check it
 # again immediately before preserving the previous record.
 if (@(Get-ChildItem -LiteralPath $control -Force -ErrorAction Stop | Where-Object Name -like 'commit-intent-*').Count -ne 0) {throw 'Retained database commit intent requires protected review.'}
 if ($checkpoint -cne $primaryCheckpoint -and (Test-Path -LiteralPath $primaryCheckpoint)) {throw 'Primary checkpoint changed during review.'}
 $prefix=if ($sameBoot -and $review.phase -ceq 'idle') {'idle-verified-instance-'} elseif ($sameBoot) {'drained-verified-instance-'} else {'reboot-verified-instance-'}
 $archive=Join-Path $control ($prefix+[guid]::NewGuid().ToString('N')+'.json')
 [IO.File]::Move($recordPath,$archive)
 Write-Host 'Previous desktop session safely retained. Starting verified ordinary POS.'
}

# Read-only interrupted-session review for Maintenance Center. Never invoke
# Complete-ArsVerifiedDesktopRestart here: that function can archive a settled record.
function Get-ArsInterruptedDesktopObservation([string]$Project,[string]$State) {
 $ErrorActionPreference='Stop'
 $mutex=New-Object Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
 $owned=$false
 try {
  try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned launcher mutex requires review.'}
  if (-not $owned) {throw 'Another startup or maintenance operation is active.'}
  . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
  $runtime=Get-ArsRegisteredPermanentRuntime $Project $State
  $control=Join-Path $State 'desktop-control'
  $recordPath=Join-Path $control 'instance.json'
  foreach ($p in @($Project,$State,$control,$recordPath)) {Assert-ArsPlainPath $p}
  $item=Get-Item -LiteralPath $recordPath -Force
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 8192) {throw 'Invalid retained process record.'}
  $digest=(Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $record=Get-Content -LiteralPath $recordPath -Raw|ConvertFrom-Json
  if ($record.project -ine $Project) {throw 'Previous application differs.'}
  $boot=Get-ArsDesktopBootTicks
  $started=0L
  if ($record.startedUtc -isnot [string] -or -not [long]::TryParse($record.startedUtc,[ref]$started)) {throw 'Invalid previous process timestamp.'}
  if ($started -ge $boot) {Assert-ArsSameBootDrainedProcessAbsent $record $boot}
  else {Assert-ArsPreviousDesktopBoot $record $boot}
  $checkpoint=Join-Path $control ('session-checkpoint-'+$record.pipe.Substring(8)+'.json')
  Assert-ArsPlainPath $checkpoint
  $checkpointDigest=(Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant()
  $package=Join-Path $Project 'package.json'
  Assert-ArsPlainPath $package
  $version=(Get-Content -LiteralPath $package -Raw|ConvertFrom-Json).version
  if ($version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$') {throw 'Invalid installed release version.'}
  $entry=Join-Path $Project 'scripts/windows-desktop-restart-review.mjs'
  Assert-ArsPlainPath $entry
  $node=Resolve-ArsPlainNodeExecutable
  $previous=$ErrorActionPreference
  Push-Location -LiteralPath $Project
  try {
   $ErrorActionPreference='Continue'
   $raw=@(& $node $entry $version '--business-review' 2>$null)
   $code=$LASTEXITCODE
  } finally {Pop-Location;$ErrorActionPreference=$previous}
  if ($code -ne 1 -or $raw.Count -ne 1) {throw 'Interrupted desktop review unavailable.'}
  $reply=$raw[0]|ConvertFrom-Json
  $o=$reply.observation
  if ($reply.schema -ne 1 -or $reply.kind -cne 'windows-desktop-restart-blocked' -or $reply.code -cnotin @('ARS-DESKTOP-CHECKPOINT-BUSY','ARS-DESKTOP-COMMIT-INTENT') -or $reply.startupAllowed -isnot [bool] -or $reply.startupAllowed -or $o.schema -ne 1 -or $o.kind -cne 'windows-desktop-blocked-observation' -or $o.recordDigest -cne $digest -or $o.checkpointDigest -cne $checkpointDigest -or $o.databaseVerified -isnot [bool] -or -not $o.databaseVerified -or $o.startupAllowed -isnot [bool] -or $o.startupAllowed -or $o.recoveryAllowed -isnot [bool] -or $o.recoveryAllowed -or $o.automaticReplayAllowed -isnot [bool] -or $o.automaticReplayAllowed) {throw 'Protected observation not verified.'}
  $total=0
  foreach ($name in @('committed','aborted','unknown','inProgress')) {
   $n=$o.counts.$name
   if (($n -isnot [int] -and $n -isnot [long]) -or $n -lt 0 -or $n -gt 64) {throw 'Invalid commit observation.'}
   $total+=$n
  }
  if ($total -ne $o.intentCount -or $total -gt 64) {throw 'Commit inventory differs.'}
  $business=$o.business
  if ($business.state -cnotin @('structural-checks-matched','exceptions-detected') -or $business.savedDraftCount -isnot [string] -or $business.savedDraftCount -cnotmatch '^(0|[1-9][0-9]{0,18})$' -or $business.accountingVerified -isnot [bool] -or $business.accountingVerified -or $business.startupAllowed -isnot [bool] -or $business.startupAllowed -or $business.recoveryAllowed -isnot [bool] -or $business.recoveryAllowed -or $business.automaticReplayAllowed -isnot [bool] -or $business.automaticReplayAllowed) {throw 'Business review not verified.'}
  $checkNames=@('emptyCompletedInvoices','invalidInvoiceLines','negativeInvoiceAmounts','customerPaymentReferences','supplierPaymentReferences','negativeProductStock','stockLogReferences','unbalancedJournals','invalidJournalLines')
  if (@($business.checks.PSObject.Properties).Count -ne $checkNames.Count) {throw 'Unexpected structural check inventory.'}
  $exceptions=0
  foreach ($name in $checkNames) {
   $n=$business.checks.$name
   if ($n -isnot [string] -or $n -cnotmatch '^(0|[1-9][0-9]{0,18})$') {throw 'Invalid structural count.'}
   if ($n -cne '0') {$exceptions++}
  }
  if (($exceptions -eq 0) -ne ($business.state -ceq 'structural-checks-matched')) {throw 'Structural review state differs.'}
  if ((Get-ArsDesktopBootTicks) -ne $boot -or (Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest -or (Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant() -cne $checkpointDigest -or (Get-ArsRegisteredPermanentRuntime $Project $State) -ine $runtime) {throw 'Interrupted session changed.'}
  if ($started -ge $boot) {Assert-ArsSameBootDrainedProcessAbsent $record $boot}
  else {Assert-ArsPreviousDesktopBoot $record $boot}
  return $o
 } finally {
  if ($owned) {$mutex.ReleaseMutex()}
  $mutex.Dispose()
 }
}
