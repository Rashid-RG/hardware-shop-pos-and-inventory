# Installed desktop lifecycle adapter. Does not authorize switching releases,
# bypass maintenance evidence or start a replacement database.
function Assert-ArsAdapterPlainPath([string]$Path) {
  $cursor=[IO.Path]::GetFullPath($Path)
  while ($cursor) {
    $item=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Linked installed lifecycle path.'}
    $cursor=Split-Path -Parent $cursor
  }
}
function New-ArsInstalledLifecycle([string]$Project,[string]$Control,[string]$Version) {
  $Project=[IO.Path]::GetFullPath($Project)
  $Control=[IO.Path]::GetFullPath($Control)
  Assert-ArsAdapterPlainPath $Project
  Assert-ArsAdapterPlainPath $Control
  if ($Version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$') {throw 'Invalid installed version.'}
  $package=Join-Path $Project 'package.json'
  Assert-ArsAdapterPlainPath $package
  if ((Get-Item -LiteralPath $package).Length -gt 65536 -or (Get-Content -LiteralPath $package -Raw|ConvertFrom-Json).version -cne $Version) {throw 'Installed version mismatch.'}
  [pscustomobject]@{project=$Project;control=$Control;version=$Version}
}
function Assert-ArsInstalledLifecycleStart($Binding) {
  $null=New-ArsInstalledLifecycle $Binding.project $Binding.control $Binding.version
  $blocked=@(Get-ChildItem -LiteralPath $Binding.control -Force -ErrorAction Stop | Where-Object {
    $_.Name -in @('maintenance.json','maintenance-shutdown.json','activation.json','handoff-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-active.json','runtime-previous.json','runtime-failed-candidate.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','runtime-migration-interrupted.json','switch-journal.json','instance.json') -or
    $_.Name -like 'runtime-switch-pending-*' -or $_.Name -like 'journal-history-*' -or $_.Name -like 'handoff-stage-*' -or $_.Name -like 'handoff-closure*'
  })
  if ($blocked.Count) {throw 'Retained evidence blocks installed startup.'}
  foreach ($name in @('.env.local','dist/server.cjs','dist/index.html','scripts/start-local.ps1','scripts/stop-local.ps1')) {
    $path=Join-Path $Binding.project $name
    Assert-ArsAdapterPlainPath $path
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {throw 'Required installed file missing.'}
  }
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {throw 'Existing POS port listener.'}
}
function Assert-ArsAdapterDefaultControl($Binding) {
  $expected=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control'
  if ($Binding.control -ine [IO.Path]::GetFullPath($expected)) {throw 'Unexpected installed control directory.'}
}
function Start-ArsInstalledLifecycle($Binding) {
  Assert-ArsAdapterDefaultControl $Binding
  Assert-ArsInstalledLifecycleStart $Binding
  # The ordinary launcher independently checks startup markers and owns
  # the launcher mutex. It is never invoked with an activation bypass.
  & (Join-Path $Binding.project 'scripts/start-local.ps1') -DesktopLaunch
}
function Stop-ArsInstalledLifecycle($Binding) {
  Assert-ArsAdapterDefaultControl $Binding
  $null=New-ArsInstalledLifecycle $Binding.project $Binding.control $Binding.version
  $script=Join-Path $Binding.project 'scripts/stop-local.ps1'
  Assert-ArsAdapterPlainPath $script
  # Existing graceful named-pipe shutdown prompts for operator consent.
  # Do not force-kill the POS or stop PostgreSQL.
  & $script -DesktopLaunch -Maintenance
}
function Assert-ArsInstalledLifecycleStopped($Binding,[string]$ProofPath='') {
  if (-not $ProofPath) {$ProofPath=Join-Path $Binding.control 'maintenance-shutdown.json'}
  $null=New-ArsInstalledLifecycle $Binding.project $Binding.control $Binding.version
  foreach ($path in @((Join-Path $Binding.control 'maintenance.json'),$ProofPath)) {
    Assert-ArsAdapterPlainPath $path
    $item=Get-Item -LiteralPath $path -Force
    if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 8192) {throw 'Invalid shutdown evidence size.'}
  }
  $hold=Get-Content -LiteralPath (Join-Path $Binding.control 'maintenance.json') -Raw|ConvertFrom-Json
  $done=Get-Content -LiteralPath $ProofPath -Raw|ConvertFrom-Json
  foreach ($record in @($hold,$done)) {
    if ($record.shutdownVerified -isnot [bool] -or $record.activationApproved -isnot [bool] -or $record.pid -isnot [int] -and $record.pid -isnot [long]) {throw 'Shutdown evidence mismatch: invalid field types.'}
  }
  if ($hold.schema -ne 1 -or $done.schema -ne 1 -or $hold.project -ine $Binding.project -or $done.project -ine $Binding.project -or $hold.pid -ne $done.pid -or $hold.startedUtc -cne $done.startedUtc -or $hold.requestedAt -cne $done.requestedAt -or $hold.shutdownVerified -ne $false -or $done.shutdownVerified -ne $true -or $hold.activationApproved -ne $false -or $done.activationApproved -ne $false) {throw 'Shutdown evidence mismatch.'}
  if ($hold.pid -isnot [int] -and $hold.pid -isnot [long]) {throw 'Shutdown evidence mismatch: invalid process ID.'}
  if ($hold.pid -lt 1 -or $hold.pid -gt [int]::MaxValue -or $hold.startedUtc -isnot [string] -or $hold.startedUtc -cnotmatch '^[1-9][0-9]{0,18}$' -or $hold.requestedAt -isnot [string] -or $done.completedAt -isnot [string]) {throw 'Shutdown evidence mismatch: invalid process or timestamp.'}
  $requested=[DateTimeOffset]::MinValue
  $completed=[DateTimeOffset]::MinValue
  if (-not [DateTimeOffset]::TryParse($hold.requestedAt,[ref]$requested) -or -not [DateTimeOffset]::TryParse($done.completedAt,[ref]$completed) -or $completed -lt $requested) {throw 'Shutdown evidence mismatch: invalid timestamp order.'}
  $old=Get-Process -Id ([int]$hold.pid) -ErrorAction SilentlyContinue
  if ($old -and $old.StartTime.ToUniversalTime().Ticks.ToString() -ceq $hold.startedUtc) {throw 'Previous managed process still active.'}
  if (Test-Path -LiteralPath (Join-Path $Binding.control 'instance.json')) {throw 'Instance evidence remains.'}
  if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {throw 'POS port still listening.'}
  $true
}

function Get-ArsInstalledLifecycleBinding([string]$Project,[string]$Control) {
  $package=Join-Path $Project 'package.json'
  Assert-ArsAdapterPlainPath $package
  $item=Get-Item -LiteralPath $package -Force -ErrorAction Stop
  if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid installed package metadata.'}
  $version=(Get-Content -LiteralPath $package -Raw | ConvertFrom-Json).version
  if ($version -isnot [string]) {throw 'Invalid installed version.'}
  New-ArsInstalledLifecycle $Project $Control $version
}


# Only a verified ordinary pre-update shutdown may be cancelled. Any retained
# switch, repair, migration or handoff evidence must use its own recovery path.
function Assert-ArsPreActivationCancellation($Binding,[string]$ProofPath='') {
  if (-not $ProofPath) {$ProofPath=Join-Path $Binding.control 'maintenance-shutdown.json'}
  $null=Assert-ArsInstalledLifecycleStopped $Binding $ProofPath
  $entries=@(Get-ChildItem -LiteralPath $Binding.control -Force -ErrorAction Stop)
  $blocked=@($entries | Where-Object {
    $_.Name -in @('activation.json','handoff-pending.json','runtime-switch-intent.json','runtime-switch-journal.json','switch-journal.json','runtime-active.json','runtime-previous.json','runtime-failed-candidate.json','release-selection.json','repair-interrupted.json','runtime-activation-interrupted.json','runtime-migration-interrupted.json') -or
    $_.Name -like 'runtime-switch-pending-*' -or $_.Name -like 'journal-history-*' -or $_.Name -like 'handoff-stage-*' -or $_.Name -like 'handoff-closure*'
  })
  if ($blocked.Count) {throw 'Activation evidence exists; use dedicated recovery procedure.'}
  $hold=Join-Path $Binding.control 'maintenance.json'
  $proof=$ProofPath
  foreach ($path in @($hold,$proof)) {
    $item=Get-Item -LiteralPath $path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid shutdown evidence.'}
    $record=Get-Content -LiteralPath $path -Raw|ConvertFrom-Json
    if ($null -ne $record.purpose) {throw 'Dedicated maintenance requires its own cancellation procedure.'}
  }
  foreach ($name in @('.env.local','dist/server.cjs','dist/index.html','scripts/start-local.ps1')) {
    $path=Join-Path $Binding.project $name
    Assert-ArsAdapterPlainPath $path
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {throw 'Existing installation is incomplete.'}
  }
  return ((Get-FileHash -LiteralPath $hold -Algorithm SHA256).Hash+':'+(Get-FileHash -LiteralPath $proof -Algorithm SHA256).Hash)
}


# Recover only the proof removed during an explicitly approved ordinary cancellation.
# The maintenance hold is never removed by this operation.
function Get-ArsCancellationProofRecovery($Binding) {
  $null=New-ArsInstalledLifecycle $Binding.project $Binding.control $Binding.version
  $hold=Join-Path $Binding.control 'maintenance.json'
  $proof=Join-Path $Binding.control 'maintenance-shutdown.json'
  if (Test-Path -LiteralPath $proof) {throw 'Shutdown proof already exists.'}
  Assert-ArsAdapterPlainPath $hold
  $holdHash=(Get-FileHash -LiteralPath $hold -Algorithm SHA256).Hash
  $verifiedArchives=@()
  $archives=@(Get-ChildItem -LiteralPath $Binding.control -Force -Directory | Where-Object {$_.Name -cmatch '^cancelled-[a-f0-9]{32}$'})
  foreach ($archive in $archives) {
    if ($archive.Attributes -band [IO.FileAttributes]::ReparsePoint) {continue}
    $receipt=Join-Path $archive.FullName 'cancellation.json'
    $savedHold=Join-Path $archive.FullName 'maintenance.json'
    $savedProof=Join-Path $archive.FullName 'maintenance-shutdown.json'
    try {
      foreach ($path in @($receipt,$savedHold,$savedProof)) {
        Assert-ArsAdapterPlainPath $path
        $item=Get-Item -LiteralPath $path -Force
        if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 8192) {throw 'Invalid cancellation archive.'}
      }
      $r=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
      if ($r.schema -ne 1 -or $r.project -ine $Binding.project -or $r.activationApproved -isnot [bool] -or $r.activationApproved -or $r.databaseRestored -isnot [bool] -or $r.databaseRestored -or $r.releaseSwitched -isnot [bool] -or $r.releaseSwitched -or $r.holdDigest -cne $holdHash -or $r.proofDigest -cnotmatch '^[A-F0-9]{64}$') {continue}
      if ((Get-FileHash -LiteralPath $savedHold -Algorithm SHA256).Hash -cne $holdHash -or (Get-FileHash -LiteralPath $savedProof -Algorithm SHA256).Hash -cne $r.proofDigest) {continue}
      $digest=Assert-ArsPreActivationCancellation $Binding $savedProof
      if ($digest -cne ($holdHash+':'+$r.proofDigest)) {continue}
      $verifiedArchives+= [pscustomobject]@{archive=$archive.FullName;proof=$savedProof;digest=$digest;receiptDigest=(Get-FileHash -LiteralPath $receipt -Algorithm SHA256).Hash}
    } catch {continue}
  }
  if ($verifiedArchives.Count -ne 1) {throw 'No unique verified cancellation archive. Maintenance remains active.'}
  return $verifiedArchives[0]
}

function Restore-ArsCancellationProof($Binding,$Reviewed,[string]$Confirmation) {
  if ($Confirmation -cne 'RESTORE SHUTDOWN PROOF') {throw 'Explicit proof recovery approval required.'}
  $mutex=New-Object System.Threading.Mutex($false,'Local\ARSDistributorPOSLauncher')
  $owned=$false
  try {
    try {$owned=$mutex.WaitOne(0)} catch [System.Threading.AbandonedMutexException] {$owned=$true;throw 'Abandoned launcher operation. Reopen recovery for review.'}
    if (-not $owned) {throw 'Another maintenance or startup operation is active.'}
    $current=Get-ArsCancellationProofRecovery $Binding
    if ($null -eq $Reviewed -or $current.archive -cne $Reviewed.archive -or $current.digest -cne $Reviewed.digest -or $current.receiptDigest -cne $Reviewed.receiptDigest) {throw 'Reviewed cancellation evidence changed.'}
    $bytes=[IO.File]::ReadAllBytes($current.proof)
    $sha=[Security.Cryptography.SHA256]::Create()
    try {$digest=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','')} finally {$sha.Dispose()}
    if ($digest -cne ($current.digest.Split(':')[1])) {throw 'Archived shutdown proof changed.'}
    $temp=Join-Path $Binding.control ('cancellation-proof-'+[guid]::NewGuid().ToString('N')+'.tmp')
    $stream=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try {$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
    try {
      $again=Get-ArsCancellationProofRecovery $Binding
      if ($again.archive -cne $current.archive -or $again.digest -cne $current.digest -or $again.receiptDigest -cne $current.receiptDigest) {throw 'Cancellation evidence changed before recovery.'}
      [IO.File]::Move($temp,(Join-Path $Binding.control 'maintenance-shutdown.json'))
      if ((Assert-ArsPreActivationCancellation $Binding) -cne $current.digest) {throw 'Restored proof requires review.'}
    } finally {
      if (Test-Path -LiteralPath $temp) {Remove-Item -LiteralPath $temp -Force}
    }
    return $true
  } finally {
    if ($owned) {$mutex.ReleaseMutex()}
    $mutex.Dispose()
  }
}
