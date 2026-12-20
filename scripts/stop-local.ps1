param([switch]$DesktopLaunch,[switch]$Maintenance,[switch]$UninstallPreparation,[string]$UninstallConfirmation,[switch]$IncidentReview,[switch]$WindowClose,[int]$ExpectedPid,[string]$ExpectedStartedUtc,[string]$MigrationOriginalProject,[string]$CoordinatorUpdateId,[string]$CoordinatorPreviousProject)
if ($WindowClose -and ($DesktopLaunch -or $Maintenance -or $UninstallPreparation -or $IncidentReview -or $ExpectedPid -lt 1 -or $ExpectedStartedUtc -cnotmatch '^[1-9][0-9]{0,18}$')) {throw 'Exact desktop window shutdown identity required.'}
if ($UninstallPreparation -and ($DesktopLaunch -or -not $Maintenance -or $UninstallConfirmation -cne 'STOP POS FOR UNINSTALL BACKUP')) {throw 'Explicit internal uninstall shutdown confirmation required.'}
if ($IncidentReview -and ($Maintenance -or $UninstallPreparation)) {throw 'Incident drain cannot authorize normal maintenance.'}
$coordinated=$PSBoundParameters.ContainsKey('CoordinatorUpdateId') -or $PSBoundParameters.ContainsKey('CoordinatorPreviousProject')
if ($coordinated -and (-not $DesktopLaunch -or -not $Maintenance -or $UninstallPreparation -or $IncidentReview -or $WindowClose -or $PSBoundParameters.ContainsKey('MigrationOriginalProject') -or $CoordinatorUpdateId -cnotmatch '^[a-f0-9]{32}$' -or -not $CoordinatorPreviousProject)) {throw 'Exact coordinated maintenance shutdown required.'}
$ErrorActionPreference = 'Stop'
try {
  $mutex = New-Object System.Threading.Mutex($false, 'Local\ARSDistributorPOSLauncher')
  $owns = $false
  try {
    try { $owns = $mutex.WaitOne($(if ($WindowClose) {5000} else {0})) } catch [System.Threading.AbandonedMutexException] { $owns = $true; if ($UninstallPreparation) {throw 'Interrupted maintenance requires review.'} }
    if (-not $owns) { throw 'ARS startup is in progress. Wait for startup to finish before shutdown.' }
    $listeners = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
    $root=Split-Path -Parent $PSScriptRoot
    if ($PSBoundParameters.ContainsKey('MigrationOriginalProject')) {
      if (-not $DesktopLaunch -or -not $Maintenance -or $UninstallPreparation -or $IncidentReview -or $WindowClose) {throw 'Exact migration shutdown mode required.'}
      . (Join-Path $PSScriptRoot 'windows-migration-shutdown-binding.ps1')
      $root=Get-ArsMigrationShutdownOriginal $root $MigrationOriginalProject
    }
    if ($coordinated) {
      . (Join-Path $PSScriptRoot 'windows-coordinator-shutdown-binding.ps1')
      $root=Get-ArsCoordinatorShutdownProject $CoordinatorUpdateId $CoordinatorPreviousProject
    }
    $recordPath=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control\instance.json'
    if ($WindowClose) {
      $cursor=Split-Path -Parent $recordPath
      while ($cursor) {
        $dir=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
        if (-not $dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid desktop shutdown control directory.'}
        $cursor=Split-Path -Parent $cursor
      }
    }
    if (-not (Test-Path -LiteralPath $recordPath -PathType Leaf)) {
      if ($listeners.Count -gt 0) { throw 'Port 3000 is still listening. No managed desktop identity found; no process or database was stopped.' }
      if ($WindowClose -and -not (Test-Path -LiteralPath $recordPath) -and -not (Get-Process -Id $ExpectedPid -ErrorAction SilentlyContinue)) {return}
      throw 'No managed desktop identity found. Shutdown completion cannot be verified.'
    }
    $item=Get-Item -LiteralPath $recordPath -Force
    if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 8192 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid desktop control record.' }
    $instanceDigest=(Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash
    $record=Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
    if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Desktop session evidence changed.'}
    if ($IncidentReview) {
      # A selected update runs from a different folder than its registration.
      # Resolve both using the same checked mapping as Recovery Center. Never
      # choose executable code or a runtime from the live instance record.
      . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
      $state=Split-Path -Parent (Split-Path -Parent $recordPath)
      $selection=Join-Path $state 'desktop-control\installed-selected-release.json'
      $authorization=Join-Path $state 'desktop-control\installed-operational-release.json'
      $registration=Join-Path $state 'runtime-registration.json'
      foreach ($entry in @($recordPath,$registration)) {Assert-ArsPlainPath $entry}
      if ((Test-Path -LiteralPath $selection) -ne (Test-Path -LiteralPath $authorization)) {throw 'Incomplete operational release selection.'}
      $registered=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
      $permanent=Get-ArsRegisteredPermanentRuntime $registered.project $state
      if (Test-Path -LiteralPath $selection) {
        Assert-ArsPlainPath $selection
        $chosen=Get-Content -LiteralPath $selection -Raw|ConvertFrom-Json
        if ($chosen.project -isnot [string] -or $chosen.project -ieq $registered.project -or [IO.Path]::GetFullPath($chosen.project) -ine $chosen.project) {throw 'Invalid selected recovery release.'}
        if ($root -ine $registered.project -and $root -ine $chosen.project) {throw 'Recovery tool is outside the registered release pair.'}
        $root=$chosen.project
      } elseif ($root -ine $registered.project) {throw 'Unregistered incident review tool.'}
      Assert-ArsPlainPath $root
      $runtime=Get-ArsWindowsBackupRuntimeRoot $root
      if ($runtime -ine $permanent) {throw 'Incident storage mismatch.'}
    }
    if ($record.schema -ne 1 -or $record.project -ine $root -or $record.pipe -cnotmatch '^ars-pos-[a-f0-9]{32}$') { throw 'Desktop control identity mismatch.' }
    if ($WindowClose -and ($record.pid -ne $ExpectedPid -or $record.startedUtc -cne $ExpectedStartedUtc)) {throw 'Desktop window belongs to a different session.'}
    $process=Get-Process -Id ([int]$record.pid) -ErrorAction Stop
    # Retain the actual Windows process handle while the verified process is
    # still alive. Get-Process alone may not cache one, so ExitCode can be
    # unavailable after the PID disappears even when shutdown succeeded.
    if ($process.Handle -eq [IntPtr]::Zero -or $process.HasExited) {throw 'Cannot retain the live managed POS process handle.'}
    if ($process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc -or $process.ProcessName -ine 'node' -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id) { throw 'Desktop process identity mismatch; no shutdown requested.' }
    if ($IncidentReview) {
      $marker=Join-Path $runtime '.ars-writer-loss.json'
      Assert-ArsPlainPath $marker
      $incidentFile=Get-Item -LiteralPath $marker -Force
      if ($incidentFile.PSIsContainer -or $incidentFile.Length -lt 1 -or $incidentFile.Length -gt 8192) {throw 'Invalid incident evidence.'}
      $incident=Get-Content -LiteralPath $marker -Raw|ConvertFrom-Json
      if ($incident.schema -ne 1 -or $incident.reason -cnotin @('writer-lease-lost','interrupted-write') -or $incident.reconciliationRequired -ne $true -or $incident.pid -ne $process.Id) {throw 'Incident does not match the running POS.'}
      $incidentDigest=(Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash.ToLowerInvariant()
      if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Session changed before review.'}
      Add-Type -AssemblyName System.Windows.Forms
      if ([Windows.Forms.MessageBox]::Show('Stop this protected POS session for recovery review? Existing records and incident evidence will remain. PostgreSQL will stay running. Normal startup is not authorized.','ARS incident review','YesNo','Question') -ne 'Yes') {return}
      if ((Get-ArsWindowsBackupRuntimeRoot $root) -ine $runtime) {throw 'Incident release changed during review.'}
      if ($process.HasExited -or (Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash.ToLowerInvariant() -cne $incidentDigest -or (Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Incident or process identity changed.'}
    } elseif ($UninstallPreparation) {
      . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
      . (Join-Path $PSScriptRoot 'windows-desktop-registration.ps1')
      . (Join-Path $PSScriptRoot 'windows-uninstall-shutdown.ps1')
      $control=Split-Path -Parent $recordPath
      $state=Split-Path -Parent $control
      foreach ($path in @($root,$state,$control,$recordPath)) {Assert-ArsPlainPath $path}
      $markers=@('maintenance.json','maintenance-shutdown.json','activation.json','runtime-active.json','runtime-switch-intent.json','runtime-switch-journal.json','runtime-activation-interrupted.json','runtime-migration-interrupted.json','handoff-pending.json','switch-journal.json','repair-interrupted.json')
      if (@(Get-ChildItem -LiteralPath $control -Force -ErrorAction Stop|Where-Object Name -in $markers).Count) {throw 'Existing maintenance evidence requires review.'}
      $instanceDigest=(Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash
      $null=Review-ArsInstallationIdentity $root $state
      $null=Review-ArsDesktopRegistration $root $state ([Environment]::GetFolderPath('DesktopDirectory')) ([Environment]::GetFolderPath('Programs'))
      if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest -or $process.HasExited -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc) {throw 'Application identity changed.'}
    } elseif ($WindowClose) {
      # Closing the bound native window explicitly requests ordinary graceful
      # shutdown. It never authorizes maintenance, recovery or a forced stop.
      if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Desktop session evidence changed.'}
    } elseif ($coordinated) {
      # The explicit update approval already created the bound durable hold.
      # No hidden modal dialog is allowed to stall the mutex-owning worker.
      if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Desktop session evidence changed.'}
    } elseif ($DesktopLaunch) {
      Add-Type -AssemblyName System.Windows.Forms
      $answer=[System.Windows.Forms.MessageBox]::Show('Finish all sales, payments and shift operations before stopping ARS. Request graceful shutdown now?','ARS Distributor POS','YesNo','Question')
      if ($answer -ne 'Yes') { return }
    } elseif ((Read-Host 'Type SHUTDOWN after completing all operations') -cne 'SHUTDOWN') { return }
    if ($Maintenance) {
      $maintenancePath=Join-Path (Split-Path -Parent $recordPath) 'maintenance.json'
      $maintenanceRecord=[ordered]@{schema=1;project=$root;pid=$process.Id;startedUtc=$record.startedUtc;requestedAt=[DateTime]::UtcNow.ToString('o');shutdownVerified=$false;activationApproved=$false}
      if ($UninstallPreparation) {$maintenanceRecord=New-ArsUninstallShutdownHold $root $record $UninstallConfirmation}
      $stream=[IO.File]::Open($maintenancePath,[IO.FileMode]::CreateNew)
      try {
        $bytes=[Text.Encoding]::UTF8.GetBytes(($maintenanceRecord | ConvertTo-Json))
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
      } finally { $stream.Dispose() }
    }
    $secure=ConvertTo-SecureString $record.protectedSecret
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $secret=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $pipe=New-Object IO.Pipes.NamedPipeClientStream('.', $record.pipe, [IO.Pipes.PipeDirection]::InOut)
    try {
      $pipe.Connect(3000)
      $command=if ($IncidentReview) {$secret+':INCIDENT_DRAIN'} else {$secret}
      $bytes=[Text.Encoding]::UTF8.GetBytes($command+[char]10)
      $pipe.Write($bytes,0,$bytes.Length)
      $pipe.Flush()
      $reader=New-Object IO.StreamReader($pipe)
      $task=$reader.ReadLineAsync()
      if (-not $task.Wait(5000)) { throw 'Shutdown acknowledgement timed out.' }
      $expectedReply=if ($IncidentReview) {'INCIDENT_DRAIN_REQUESTED'} else {'SHUTDOWN_REQUESTED'}
      if ($task.Result -ceq 'REVIEW_REQUIRED') {throw 'Business data protection is active. Open Database Recovery Center and select Stop POS for review. PostgreSQL remains running.'}
      if ($task.Result -cne $expectedReply) { throw 'Shutdown not accepted. Review transactions before retrying.' }
    } finally { $pipe.Dispose() }
    if (-not $process.WaitForExit(120000)) { throw 'Graceful shutdown remains pending. No process was forcibly terminated.' }
    if ($IncidentReview) {
      if ($process.ExitCode -ne 23 -or (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)) {throw 'Protected session exit not verified.'}
      $receiptPath=Join-Path $runtime '.ars-writer-drain.json'
      Assert-ArsPlainPath $receiptPath
      $receiptFile=Get-Item -LiteralPath $receiptPath -Force
      if ($receiptFile.PSIsContainer -or $receiptFile.Length -gt 8192) {throw 'Invalid drain receipt.'}
      $receipt=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
      if ($receipt.schema -ne 1 -or $receipt.kind -cne 'incident-session-drained' -or $receipt.pid -ne $record.pid -or $receipt.incidentDigest -cne $incidentDigest -or $receipt.poolDrained -ne $true -or $receipt.writerSessionClosed -ne $true -or $receipt.startupAllowed -ne $false -or $receipt.recoveryAllowed -ne $false -or (Get-FileHash -LiteralPath $marker -Algorithm SHA256).Hash.ToLowerInvariant() -cne $incidentDigest -or (Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Protected session receipt mismatch.'}
      # Preserve instance record as well as incident evidence for the recovery coordinator.
      return [pscustomobject]@{state='incident-session-drained';startupAllowed=$false;recoveryAllowed=$false}
    }
    if ($process.ExitCode -ne 0) {
      $observedExit=if ($null -eq $process.ExitCode) {'unavailable'} else {[string]$process.ExitCode}
      throw "Application did not exit successfully (exit code: $observedExit); maintenance remains unverified."
    }
    if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { throw 'Another application listener exists. Maintenance remains unverified.' }
    if ($Maintenance) {
      # Publish completion separately. A failed or interrupted write leaves the original block in place.
      $verifiedPath=Join-Path (Split-Path -Parent $recordPath) 'maintenance-shutdown.json'
      if ($UninstallPreparation) {
        if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Instance evidence changed.'}
        $null=Review-ArsInstallationIdentity $root $state
        $null=Review-ArsDesktopRegistration $root $state ([Environment]::GetFolderPath('DesktopDirectory')) ([Environment]::GetFolderPath('Programs'))
      }
      $maintenanceRecord.shutdownVerified=$true
      $maintenanceRecord.completedAt=[DateTime]::UtcNow.ToString('o')
      $stream=[IO.File]::Open($verifiedPath,[IO.FileMode]::CreateNew)
      try {
        $bytes=[Text.Encoding]::UTF8.GetBytes(($maintenanceRecord | ConvertTo-Json))
        $stream.Write($bytes,0,$bytes.Length)
        $stream.Flush($true)
      } finally { $stream.Dispose() }
    }
    if ($WindowClose) {
      # Archive only after the authenticated shutdown, actual exit code 0 and
      # disappearance of the listener. Retain evidence if publication fails.
      if ((Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $instanceDigest) {throw 'Desktop session evidence changed.'}
      $archive=Join-Path (Split-Path -Parent $recordPath) ('closed-instance-'+[guid]::NewGuid().ToString('N')+'.json')
      [IO.File]::Move($recordPath,$archive)
    } else {Remove-Item -LiteralPath $recordPath}
    $message='Managed ARS application exited successfully. PostgreSQL was left running.'
    Write-Host $message
    if ($DesktopLaunch -and -not $coordinated) {
      Add-Type -AssemblyName System.Windows.Forms
      [void][System.Windows.Forms.MessageBox]::Show($message,'ARS Distributor POS','OK','Information')
    }
  } finally {
    if ($owns) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
  }
} catch {
  if ($coordinated) {throw}
  if ($DesktopLaunch) {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message,'ARS Distributor POS','OK','Warning')
    exit 1
  }
  throw
}
