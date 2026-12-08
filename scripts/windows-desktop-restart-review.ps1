# The ordinary launcher holds its named mutex throughout this review.
# A proven earlier boot and settled session, or a same-boot drained session
# whose process is absent, may be reviewed. No incident is cleared.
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
# is refused. The protected database reviewer must separately prove drained.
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
  if ($ExpectedPid -lt 1 -or $Record.schema -ne 1 -or $Record.pid -ne $ExpectedPid -or $Record.project -ine $Project -or $Record.startedUtc -isnot [string] -or $Record.startedUtc -cnotmatch '^[1-9][0-9]{0,18}([string]$Project,[string]$State,[string]$Version) {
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
 $runtime=Get-ArsRegisteredPermanentRuntime $Project $State
 if ($env:ARS_RUNTIME_ROOT -ine $runtime) {throw 'Desktop restart runtime mapping changed.'}
 $name='session-checkpoint-'+$record.pipe.Substring(8)+'.json'
 $checkpoint=Join-Path $control $name
 if (-not (Test-Path -LiteralPath $checkpoint -PathType Leaf)) {throw 'Previous session has no durable shutdown checkpoint. Retain its control record for support review.'}
 Assert-ArsPlainPath $checkpoint
 $checkpointDigest=(Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant()
 $savedPreference=$ErrorActionPreference
 try {
  $ErrorActionPreference='Continue'
  $PSNativeCommandUseErrorActionPreference=$false
  $reviewNode=Resolve-ArsPlainNodeExecutable
  $raw=@(& $reviewNode (Join-Path $PSScriptRoot 'windows-desktop-restart-review.mjs') $Version 2>$null)
  $exitCode=$LASTEXITCODE
 } finally {$ErrorActionPreference=$savedPreference}
 if ($exitCode -ne 0 -and $raw.Count -eq 1) {
  $blocked=$null
  try {$blocked=$raw[0]|ConvertFrom-Json -ErrorAction Stop} catch {}
  if ($blocked.schema -eq 1 -and $blocked.kind -ceq 'windows-desktop-restart-blocked' -and $blocked.code -ceq 'ARS-DESKTOP-CHECKPOINT-BUSY' -and $blocked.startupAllowed -is [bool] -and -not $blocked.startupAllowed) {
   throw 'ARS could not verify completion of the previous session. Your database and recovery records are retained. Open Maintenance Center for review. Reference: ARS-DESKTOP-CHECKPOINT-BUSY.'
  }
 }
 if ($exitCode -ne 0 -or $raw.Count -ne 1) {throw 'Previous desktop session or registered database could not be verified. Recovery evidence retained.'}
 $review=$raw[0]|ConvertFrom-Json
 if ($review.schema -ne 1 -or $review.kind -cne 'windows-desktop-restart-review' -or $review.recordDigest -cne $digest -or $review.checkpointDigest -cne $checkpointDigest -or $review.checkpointName -cne $name -or $review.pid -ne $record.pid -or $review.startedUtc -cne $record.startedUtc -or $review.phase -cnotin @('idle','drained') -or $review.databaseVerified -ne $true -or $review.activationAllowed -ne $false) {throw 'Previous desktop review binding mismatch.'}
 if ((Get-ArsDesktopBootTicks) -ne $boot) {throw 'Windows boot observation changed.'}
 if ($sameBoot) {
  if ($review.phase -cne 'drained') {throw 'Same-boot restart requires a durable drained checkpoint. Incident review remains required.'}
  Assert-ArsSameBootDrainedProcessAbsent $record $boot
 } else {Assert-ArsPreviousDesktopBoot $record $boot}
 foreach ($p in @($recordPath,$checkpoint)) {Assert-ArsPlainPath $p}
 if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest -or (Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant() -cne $checkpointDigest -or (Get-ArsRegisteredPermanentRuntime $Project $State) -ine $runtime) {throw 'Previous desktop review evidence changed.'}
 # The review took the actual PostgreSQL gate/writer/fence and observed
 # no other clients. The new server independently reacquires its own
 # locks and rechecks all ordinary startup/incident guards before writes.
 $prefix=if ($sameBoot) {'drained-verified-instance-'} else {'reboot-verified-instance-'}
 $archive=Join-Path $control ($prefix+[guid]::NewGuid().ToString('N')+'.json')
 [IO.File]::Move($recordPath,$archive)
 Write-Host 'Previous desktop session safely retained. Starting verified ordinary POS.'
}
 -or $Record.pipe -cnotmatch '^ars-pos-[a-f0-9]{32}([string]$Project,[string]$State,[string]$Version) {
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
 $runtime=Get-ArsRegisteredPermanentRuntime $Project $State
 if ($env:ARS_RUNTIME_ROOT -ine $runtime) {throw 'Desktop restart runtime mapping changed.'}
 $name='session-checkpoint-'+$record.pipe.Substring(8)+'.json'
 $checkpoint=Join-Path $control $name
 if (-not (Test-Path -LiteralPath $checkpoint -PathType Leaf)) {throw 'Previous session has no durable shutdown checkpoint. Retain its control record for support review.'}
 Assert-ArsPlainPath $checkpoint
 $checkpointDigest=(Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant()
 $savedPreference=$ErrorActionPreference
 try {
  $ErrorActionPreference='Continue'
  $PSNativeCommandUseErrorActionPreference=$false
  $reviewNode=Resolve-ArsPlainNodeExecutable
  $raw=@(& $reviewNode (Join-Path $PSScriptRoot 'windows-desktop-restart-review.mjs') $Version 2>$null)
  $exitCode=$LASTEXITCODE
 } finally {$ErrorActionPreference=$savedPreference}
 if ($exitCode -ne 0 -or $raw.Count -ne 1) {throw 'Previous desktop session or registered database could not be verified. Recovery evidence retained.'}
 $review=$raw[0]|ConvertFrom-Json
 if ($review.schema -ne 1 -or $review.kind -cne 'windows-desktop-restart-review' -or $review.recordDigest -cne $digest -or $review.checkpointDigest -cne $checkpointDigest -or $review.checkpointName -cne $name -or $review.pid -ne $record.pid -or $review.startedUtc -cne $record.startedUtc -or $review.phase -cnotin @('idle','drained') -or $review.databaseVerified -ne $true -or $review.activationAllowed -ne $false) {throw 'Previous desktop review binding mismatch.'}
 if ((Get-ArsDesktopBootTicks) -ne $boot) {throw 'Windows boot observation changed.'}
 if ($sameBoot) {
  if ($review.phase -cne 'drained') {throw 'Same-boot restart requires a durable drained checkpoint. Incident review remains required.'}
  Assert-ArsSameBootDrainedProcessAbsent $record $boot
 } else {Assert-ArsPreviousDesktopBoot $record $boot}
 foreach ($p in @($recordPath,$checkpoint)) {Assert-ArsPlainPath $p}
 if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest -or (Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant() -cne $checkpointDigest -or (Get-ArsRegisteredPermanentRuntime $Project $State) -ine $runtime) {throw 'Previous desktop review evidence changed.'}
 # The review took the actual PostgreSQL gate/writer/fence and observed
 # no other clients. The new server independently reacquires its own
 # locks and rechecks all ordinary startup/incident guards before writes.
 $prefix=if ($sameBoot) {'drained-verified-instance-'} else {'reboot-verified-instance-'}
 $archive=Join-Path $control ($prefix+[guid]::NewGuid().ToString('N')+'.json')
 [IO.File]::Move($recordPath,$archive)
 Write-Host 'Previous desktop session safely retained. Starting verified ordinary POS.'
}
 -or $Digest -cnotmatch '^[A-F0-9]{64}([string]$Project,[string]$State,[string]$Version) {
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
 $runtime=Get-ArsRegisteredPermanentRuntime $Project $State
 if ($env:ARS_RUNTIME_ROOT -ine $runtime) {throw 'Desktop restart runtime mapping changed.'}
 $name='session-checkpoint-'+$record.pipe.Substring(8)+'.json'
 $checkpoint=Join-Path $control $name
 if (-not (Test-Path -LiteralPath $checkpoint -PathType Leaf)) {throw 'Previous session has no durable shutdown checkpoint. Retain its control record for support review.'}
 Assert-ArsPlainPath $checkpoint
 $checkpointDigest=(Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant()
 $savedPreference=$ErrorActionPreference
 try {
  $ErrorActionPreference='Continue'
  $PSNativeCommandUseErrorActionPreference=$false
  $reviewNode=Resolve-ArsPlainNodeExecutable
  $raw=@(& $reviewNode (Join-Path $PSScriptRoot 'windows-desktop-restart-review.mjs') $Version 2>$null)
  $exitCode=$LASTEXITCODE
 } finally {$ErrorActionPreference=$savedPreference}
 if ($exitCode -ne 0 -or $raw.Count -ne 1) {throw 'Previous desktop session or registered database could not be verified. Recovery evidence retained.'}
 $review=$raw[0]|ConvertFrom-Json
 if ($review.schema -ne 1 -or $review.kind -cne 'windows-desktop-restart-review' -or $review.recordDigest -cne $digest -or $review.checkpointDigest -cne $checkpointDigest -or $review.checkpointName -cne $name -or $review.pid -ne $record.pid -or $review.startedUtc -cne $record.startedUtc -or $review.phase -cnotin @('idle','drained') -or $review.databaseVerified -ne $true -or $review.activationAllowed -ne $false) {throw 'Previous desktop review binding mismatch.'}
 if ((Get-ArsDesktopBootTicks) -ne $boot) {throw 'Windows boot observation changed.'}
 if ($sameBoot) {
  if ($review.phase -cne 'drained') {throw 'Same-boot restart requires a durable drained checkpoint. Incident review remains required.'}
  Assert-ArsSameBootDrainedProcessAbsent $record $boot
 } else {Assert-ArsPreviousDesktopBoot $record $boot}
 foreach ($p in @($recordPath,$checkpoint)) {Assert-ArsPlainPath $p}
 if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest -or (Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant() -cne $checkpointDigest -or (Get-ArsRegisteredPermanentRuntime $Project $State) -ine $runtime) {throw 'Previous desktop review evidence changed.'}
 # The review took the actual PostgreSQL gate/writer/fence and observed
 # no other clients. The new server independently reacquires its own
 # locks and rechecks all ordinary startup/incident guards before writes.
 $prefix=if ($sameBoot) {'drained-verified-instance-'} else {'reboot-verified-instance-'}
 $archive=Join-Path $control ($prefix+[guid]::NewGuid().ToString('N')+'.json')
 [IO.File]::Move($recordPath,$archive)
 Write-Host 'Previous desktop session safely retained. Starting verified ordinary POS.'
}
) {return $false}
  $file=Get-Item -LiteralPath $RecordPath -Force -ErrorAction Stop
  if ($file.PSIsContainer -or $file.Length -lt 1 -or $file.Length -gt 8192 -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $RecordPath -Algorithm SHA256 -ErrorAction Stop).Hash -cne $Digest) {return $false}
  $old=@(Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId = '+$ExpectedPid) -ErrorAction Stop)
  $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq 3000)
  return ($old.Count -eq 0 -and $listeners.Count -eq 0 -and (Get-FileHash -LiteralPath $RecordPath -Algorithm SHA256 -ErrorAction Stop).Hash -ceq $Digest)
 } catch {return $false}
}
function Complete-ArsVerifiedDesktopRestart([string]$Project,[string]$State,[string]$Version) {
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
 $runtime=Get-ArsRegisteredPermanentRuntime $Project $State
 if ($env:ARS_RUNTIME_ROOT -ine $runtime) {throw 'Desktop restart runtime mapping changed.'}
 $name='session-checkpoint-'+$record.pipe.Substring(8)+'.json'
 $checkpoint=Join-Path $control $name
 if (-not (Test-Path -LiteralPath $checkpoint -PathType Leaf)) {throw 'Previous session has no durable shutdown checkpoint. Retain its control record for support review.'}
 Assert-ArsPlainPath $checkpoint
 $checkpointDigest=(Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant()
 $savedPreference=$ErrorActionPreference
 try {
  $ErrorActionPreference='Continue'
  $PSNativeCommandUseErrorActionPreference=$false
  $reviewNode=Resolve-ArsPlainNodeExecutable
  $raw=@(& $reviewNode (Join-Path $PSScriptRoot 'windows-desktop-restart-review.mjs') $Version 2>$null)
  $exitCode=$LASTEXITCODE
 } finally {$ErrorActionPreference=$savedPreference}
 if ($exitCode -ne 0 -or $raw.Count -ne 1) {throw 'Previous desktop session or registered database could not be verified. Recovery evidence retained.'}
 $review=$raw[0]|ConvertFrom-Json
 if ($review.schema -ne 1 -or $review.kind -cne 'windows-desktop-restart-review' -or $review.recordDigest -cne $digest -or $review.checkpointDigest -cne $checkpointDigest -or $review.checkpointName -cne $name -or $review.pid -ne $record.pid -or $review.startedUtc -cne $record.startedUtc -or $review.phase -cnotin @('idle','drained') -or $review.databaseVerified -ne $true -or $review.activationAllowed -ne $false) {throw 'Previous desktop review binding mismatch.'}
 if ((Get-ArsDesktopBootTicks) -ne $boot) {throw 'Windows boot observation changed.'}
 if ($sameBoot) {
  if ($review.phase -cne 'drained') {throw 'Same-boot restart requires a durable drained checkpoint. Incident review remains required.'}
  Assert-ArsSameBootDrainedProcessAbsent $record $boot
 } else {Assert-ArsPreviousDesktopBoot $record $boot}
 foreach ($p in @($recordPath,$checkpoint)) {Assert-ArsPlainPath $p}
 if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $digest -or (Get-FileHash -LiteralPath $checkpoint -Algorithm SHA256).Hash.ToLowerInvariant() -cne $checkpointDigest -or (Get-ArsRegisteredPermanentRuntime $Project $State) -ine $runtime) {throw 'Previous desktop review evidence changed.'}
 # The review took the actual PostgreSQL gate/writer/fence and observed
 # no other clients. The new server independently reacquires its own
 # locks and rechecks all ordinary startup/incident guards before writes.
 $prefix=if ($sameBoot) {'drained-verified-instance-'} else {'reboot-verified-instance-'}
 $archive=Join-Path $control ($prefix+[guid]::NewGuid().ToString('N')+'.json')
 [IO.File]::Move($recordPath,$archive)
 Write-Host 'Previous desktop session safely retained. Starting verified ordinary POS.'
}
