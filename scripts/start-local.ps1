param([switch]$DesktopLaunch,[string]$RecoveryAuthorizationDigest,[string]$InterruptedReadinessPreparationDigest,[string]$CoordinatorRestartId,[switch]$NormalRetry)
$coordinated=$PSBoundParameters.ContainsKey('CoordinatorRestartId')
if ($coordinated -and (-not $DesktopLaunch -or $RecoveryAuthorizationDigest -or $InterruptedReadinessPreparationDigest -or $CoordinatorRestartId -cnotmatch '^[a-f0-9]{32}$')) {throw 'Exact coordinated restart required.'}
$ErrorActionPreference = 'Stop'
$arsConfigGuard = $null
$arsFailureStage = 'startup'
$launchMutex = $null
$ownsLaunch = $false
$startupClock=[Diagnostics.Stopwatch]::StartNew()
function Publish-ArsStartupStage([string]$stage) {
  if ($DesktopLaunch) {Write-Host ('ARS_STARTUP_STAGE '+$stage+' '+[long]$startupClock.ElapsedMilliseconds)}
}
try {

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location (Join-Path $scriptDir '..')
. (Join-Path $scriptDir 'windows-setup-destination.ps1')
$arsNode=$null
if ($DesktopLaunch) {$arsNode=Resolve-ArsPlainNodeExecutable}
else {$arsNode='node'}
if ($DesktopLaunch) {
  . (Join-Path $scriptDir 'windows-desktop-window.ps1')
  $launchMutex = New-Object System.Threading.Mutex($false, 'Local\ARSDistributorPOSLauncher')
  try { $ownsLaunch = $launchMutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $ownsLaunch = $true }
  if (-not $ownsLaunch) { return }
}

Publish-ArsStartupStage 'installation'
# Block both desktop and development launcher paths during retained maintenance.
$maintenancePath=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control\maintenance.json'
$controlPath=Split-Path -Parent $maintenancePath
if ($coordinated) {
  $receiptPath=Join-Path $controlPath 'installed-operational-release.json'
  Assert-ArsPlainPath $receiptPath
  $receiptItem=Get-Item -LiteralPath $receiptPath -Force
  if ($receiptItem.PSIsContainer -or $receiptItem.Length -lt 1 -or $receiptItem.Length -gt 65536) {throw 'Invalid coordinated restart evidence.'}
  $receipt=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
  if ($receipt.schema -ne 1 -or $receipt.kind -cne 'installed-cold-restart-authorization' -or $receipt.id -cne $CoordinatorRestartId -or $receipt.activationAllowed -isnot [bool] -or $receipt.activationAllowed -or $receipt.protectedChildStopped -ne $true -or $receipt.writerReclaimed -ne $true) {throw 'Coordinated restart receipt mismatch.'}
}
if (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $controlPath) 'recovery-bootstrap-transaction')) {throw 'Recovery toolkit transaction requires dedicated support review. Startup remains blocked.'}
if (Test-Path -LiteralPath $controlPath) {
  $controlItem=Get-Item -LiteralPath $controlPath -Force
  if (-not $controlItem.PSIsContainer -or ($controlItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid desktop control directory.' }
  $blocking=@(Get-ChildItem -LiteralPath $controlPath -Force | Where-Object {
    $_.Name -in @('runtime-activation-interrupted.json','runtime-switch-intent.json','handoff-pending.json','installed-update-pending.json','cloud-recovery-pending.json',
      'repair-interrupted.json','maintenance-shutdown.json','activation.json','runtime-switch-journal.json',
      'runtime-active.json','runtime-previous.json','runtime-failed-candidate.json','release-selection.json','switch-journal.json','runtime-migration-interrupted.json') -or
    $_.Name -like 'runtime-switch-pending-*' -or $_.Name -like 'journal-history-*' -or $_.Name -like 'handoff-stage-*' -or $_.Name -like 'handoff-closure*'
  })
  if ($blocking.Count -gt 0) { throw 'Unresolved update or activation incident. Contact RS Nextward support before restarting.' }
}
if (Test-Path -LiteralPath $maintenancePath) {
  throw 'ARS is in retained maintenance mode. Do not restart until recovery or update preparation has been reviewed.'
}

# Resolve the durable selected release using the original launcher while
# retaining the launcher mutex. An arbitrary external runtime remains blocked.
$managedSelection=$false
$statePath=Split-Path -Parent $controlPath
$runtimeRegistration=Join-Path $statePath 'runtime-registration.json'
# Check the permanent incident inventory before selected-release resolution:
# the resolver is intentionally fail-closed while an incident is retained.
$permanentRuntime=Join-Path $statePath 'runtime'
$recoveryNames=@('.ars-writer-loss.json','.ars-writer-drain.json','.ars-writer-drain-request.json','.ars-writer-recovery-pending.json','.ars-writer-restart-pending.json','.ars-support-review.json','.ars-writer-cold-start.json')
$recoveryEntries=@()
if (Test-Path -LiteralPath $permanentRuntime) {
 $recoveryEntries=@(Get-ChildItem -LiteralPath $permanentRuntime -Force | Where-Object {$_.Name -in $recoveryNames})
}
function Show-ArsStartupHold {
 if ($NormalRetry -or $RecoveryAuthorizationDigest -or $InterruptedReadinessPreparationDigest -or $coordinated) {
  & (Join-Path $scriptDir 'show-windows-recovery-center.ps1')
  return
 }
 $choice=@(& (Join-Path $scriptDir 'show-windows-recovery-center.ps1') -OfferNormalRetry)
 if ($choice.Count -eq 1 -and $choice[0] -is [string] -and $choice[0] -ceq 'retry-normal-start') {
  # Reacquire the mutex and re-read all holds. Never inherit a recovery grant.
  & (Join-Path $scriptDir 'start-local.ps1') -DesktopLaunch -NormalRetry
 }
}
if ($InterruptedReadinessPreparationDigest -and (-not $RecoveryAuthorizationDigest -or $InterruptedReadinessPreparationDigest -cnotmatch '^[a-f0-9]{64}$')) {throw 'Bound readiness-only launch required.'}
if ($RecoveryAuthorizationDigest) {
 if (-not $DesktopLaunch -or $RecoveryAuthorizationDigest -cnotmatch '^[a-f0-9]{64}$' -or $recoveryEntries.Count -ne 1 -or $recoveryEntries[0].Name -cne '.ars-writer-cold-start.json') {throw 'Bound recovery launch required.'}
 if ($InterruptedReadinessPreparationDigest) {& $arsNode (Join-Path $scriptDir 'writer-loss-cold-launch-check.mjs') $RecoveryAuthorizationDigest $InterruptedReadinessPreparationDigest *> $null}
 else {& $arsNode (Join-Path $scriptDir 'writer-loss-cold-launch-check.mjs') $RecoveryAuthorizationDigest *> $null}
 if ($LASTEXITCODE -ne 0) {throw 'Recovery startup authorization unavailable.'}
} elseif ($DesktopLaunch -and $recoveryEntries.Count -gt 0) {
 if ($ownsLaunch) {$launchMutex.ReleaseMutex();$ownsLaunch=$false}
 if ($coordinated) {throw 'Retained incident requires dedicated recovery review.'}
 Show-ArsStartupHold
 return
}
if ($DesktopLaunch) {
  $resolver=Join-Path $scriptDir 'resolve-installed-operational-release.mjs'
  if ((Test-Path -LiteralPath (Join-Path $controlPath 'installed-selected-release.json')) -or (Test-Path -LiteralPath (Join-Path $controlPath 'cloud-operational-restart.json'))) {
    # Hold the selected runtime file read-only through the ready handshake.
    # Never modify the receipt, existing record or server-side checks.
    $guardedLaunch = -not $RecoveryAuthorizationDigest -and
      (Test-Path -LiteralPath (Join-Path $controlPath 'installed-selected-release.json')) -and
      -not (Test-Path -LiteralPath (Join-Path $controlPath 'cloud-operational-restart.json')) -and
      -not (Test-Path -LiteralPath (Join-Path $controlPath 'repair-operational-authorization.json'))
    if ($guardedLaunch) {
      $arsFailureStage='config-review'
      $guardPath=Join-Path $permanentRuntime '.env.local'
      $arsConfigGuard=[IO.File]::Open($guardPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    }
    $raw=if ($RecoveryAuthorizationDigest) {@(& $arsNode $resolver $RecoveryAuthorizationDigest)} else {@(& $arsNode $resolver)}
    if ($LASTEXITCODE -eq 23) {
      $arsFailureStage='config-mismatch'
      throw 'ARS_CONFIG_REVIEW: Cannot verify the registered configuration. No new server was started. Contact RS Nextward support.'
    }
    $arsFailureStage='startup'
    if ($LASTEXITCODE -ne 0) {throw 'Selected installed release could not be verified.'}
    $selected=($raw -join "`n") | ConvertFrom-Json
    if ($selected.managed -ne $true -or $selected.project -isnot [string] -or $selected.runtime -isnot [string]) {throw 'Invalid installed release selection.'}
    if ((Get-FileHash -LiteralPath (Join-Path $selected.project 'dist/server.cjs') -Algorithm SHA256).Hash -ine $selected.serverDigest) {throw 'Selected executable changed.'}
    Set-Location -LiteralPath $selected.project
    $env:ARS_RUNTIME_ROOT=$selected.runtime
    $managedSelection=$true
  } elseif (Test-Path -LiteralPath $runtimeRegistration) {
    . (Join-Path $scriptDir 'windows-fresh-permanent-runtime.ps1')
    $env:ARS_RUNTIME_ROOT=Get-ArsRegisteredPermanentRuntime (Get-Location).Path $statePath
    $managedSelection=$true
  } elseif ((Test-Path -LiteralPath (Join-Path $statePath 'runtime')) -or ((Test-Path -LiteralPath $statePath) -and @(Get-ChildItem -LiteralPath $statePath -Force | Where-Object {$_.Name -like '.fresh-runtime-*'}).Count)) {
    throw 'Unfinished permanent runtime registration. No startup authorized.'
  }
}
. (Join-Path $scriptDir 'windows-runtime-paths.ps1')
$runtimeRoot=Get-ArsWindowsRuntimeRoot (Get-Location).Path
$configPath=Join-Path $runtimeRoot '.env.local'
$writerIncident=Join-Path $runtimeRoot '.ars-writer-loss.json'
if ($DesktopLaunch -and ((Test-Path -LiteralPath $writerIncident) -or (Test-Path -LiteralPath (Join-Path $runtimeRoot '.ars-writer-drain.json')) -or (Test-Path -LiteralPath (Join-Path $runtimeRoot '.ars-writer-drain-request.json')) -or (Test-Path -LiteralPath (Join-Path $runtimeRoot '.ars-writer-recovery-pending.json')) -or (Test-Path -LiteralPath (Join-Path $runtimeRoot '.ars-writer-restart-pending.json')))) {
  # The modal recovery center owns no launcher mutex; its workers acquire it independently.
  if ($ownsLaunch) {$launchMutex.ReleaseMutex();$ownsLaunch=$false}
  if ($coordinated) {throw 'Retained incident requires dedicated recovery review.'}
  Show-ArsStartupHold
  return
}
$externalRuntime=$null -ne [Environment]::GetEnvironmentVariable('ARS_RUNTIME_ROOT','Process')
if ($externalRuntime -and -not $managedSelection) {
  throw 'External runtime startup is disabled until stable database binding and activation are verified.'
}
if ($managedSelection) {
  if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {throw 'Managed permanent configuration missing.'}
} else {
  if (-not (Test-Path '.env.local')) {
    Write-Host '.env.local not found. Creating it from .env.example...'
    Copy-Item '.env.example' '.env.local'
    Write-Host '.env.local created. Configure JWT_SECRET before shop use. Create administrator through first-time setup.'
  }
}

function Get-DatabaseUrlFromEnvFile {
  $dbLine = Get-Content -LiteralPath $configPath | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
  if (-not $dbLine) {
    return ''
  }

  return (($dbLine -replace '^\s*DATABASE_URL\s*=\s*', '').Trim())
}

function Invoke-ArsDockerProbe([string]$arguments,[int]$timeoutMs=5000) {
  # Only the local Docker CLI started by this function is disposable. A
  # timeout never terminates Docker Desktop, PostgreSQL, or a POS server.
  $docker=Get-Command docker.exe -CommandType Application -ErrorAction Stop
  $info=New-Object Diagnostics.ProcessStartInfo
  $info.FileName=$docker.Source
  $info.Arguments=$arguments
  $info.UseShellExecute=$false
  $info.CreateNoWindow=$true
  $info.RedirectStandardOutput=$true
  $info.RedirectStandardError=$true
  $probe=[Diagnostics.Process]::Start($info)
  try {
    $stdout=$probe.StandardOutput.ReadToEndAsync()
    $stderr=$probe.StandardError.ReadToEndAsync()
    if (-not $probe.WaitForExit($timeoutMs)) {
      if (-not $probe.HasExited) {try {$probe.Kill()} catch {}}
      return [pscustomobject]@{success=$false;output=''}
    }
    if (-not $stdout.Wait(1000) -or -not $stderr.Wait(1000)) {return [pscustomobject]@{success=$false;output=''}}
    return [pscustomobject]@{success=($probe.ExitCode -eq 0);output=$stdout.Result.Trim()}
  } finally {$probe.Dispose()}
}
function Test-DockerDaemon {
  try {return (Invoke-ArsDockerProbe 'info --format "{{.ServerVersion}}"').success}
  catch {return $false}
}
# Do not charge time spent asleep to a launch deadline. Measure between
# completed probes. Even a slow CLI is bounded, and cannot extend the
# window indefinitely. This helper grants no permission to launch.
function Update-ArsStartupWait($Clock,[hashtable]$Progress) {
  $now=$Clock.Elapsed.TotalSeconds
  if (($now-$Progress.last) -gt 45 -and $Progress.resumes -lt 3) {
    $Clock.Restart()
    $Progress.resumes++
    $now=0
  }
  $Progress.last=$now
}
function Assert-ArsLocalDockerContext([switch]$AllowUnavailable) {
  if ($env:DOCKER_HOST -or $env:DOCKER_CONTEXT) {throw 'Docker environment overrides are unsupported for installed ARS. Select the local Docker Desktop context.'}
  $context=Invoke-ArsDockerProbe 'context show'
  if (-not $context.success) {
    if ($AllowUnavailable) {return $false}
    throw 'Local Docker context could not be verified.'
  }
  if ($context.output -cnotmatch '^[A-Za-z0-9_.-]+$') {throw 'Invalid local Docker context.'}
  $observed=Invoke-ArsDockerProbe ('context inspect '+$context.output)
  if (-not $observed.success) {
    if ($AllowUnavailable) {return $false}
    throw 'Docker context could not be inspected.'
  }
  $records=@($observed.output|ConvertFrom-Json)
  if ($records.Count -ne 1 -or $records[0].Endpoints.docker.Host -notmatch '^npipe://') {throw 'Installed ARS requires a local Windows Docker endpoint.'}
  if ($AllowUnavailable) {return $true}
}

# Read-only observation of the exact previously provisioned container.
# A transient daemon failure is retryable; a mismatched identity never is.
function Get-ArsPilotContainer([string]$ExpectedId='') {
  if (-not (Assert-ArsLocalDockerContext -AllowUnavailable)) {return $null}
  $inspection=Invoke-ArsDockerProbe 'inspect ars-windows-pilot-postgres'
  if (-not $inspection.success -or -not $inspection.output) {return $null}
  $containers=@($inspection.output|ConvertFrom-Json)
  if ($containers.Count -ne 1 -or $containers[0].Name -cne '/ars-windows-pilot-postgres' -or $containers[0].Id -cnotmatch '^[a-f0-9]{64}$') {throw 'Unexpected pilot database container.'}
  $candidate=$containers[0]
  if ($candidate.Config.Labels.'com.docker.compose.project' -cne 'ars-windows-pilot' -or $candidate.Config.Labels.'com.docker.compose.service' -cne 'postgres') { throw 'Unexpected pilot container identity.' }
  $mount=@($candidate.Mounts | Where-Object { $_.Destination -eq '/var/lib/postgresql/data' })
  if ($mount.Count -ne 1 -or $mount[0].Type -ne 'volume' -or $mount[0].Name -cne 'ars-windows-pilot_pilot_pgdata') { throw 'Pilot database volume binding mismatch.' }
  $ports=@($candidate.HostConfig.PortBindings.'5432/tcp')
  if ($ports.Count -ne 1 -or $ports[0].HostIp -cne '127.0.0.1' -or $ports[0].HostPort -cne '5433') { throw 'Pilot database network binding mismatch.' }
  if ($ExpectedId -and $candidate.Id -cne $ExpectedId) {throw 'Registered ARS container changed during startup. No replacement was started.'}
  return $candidate
}

function Start-DockerDesktopIfAvailable {
  $dockerDesktopPaths = @(
    'C:\Program Files\Docker\Docker\Docker Desktop.exe',
    'C:\Program Files\Docker\Docker\Docker Desktop',
    "$env:LOCALAPPDATA\Docker\Docker Desktop.exe"
  )

  foreach ($path in $dockerDesktopPaths) {
    if (Test-Path $path) {
      Write-Host 'Starting Docker Desktop...'
      Start-Process -FilePath $path | Out-Null
      return $true
    }
  }

  return $false
}

function Wait-ForDockerCompose([int]$timeoutSeconds = 180) {
  $deadline = (Get-Date).AddSeconds($timeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Try-StartDockerCompose) {
      return $true
    }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Try-StartDockerCompose {
  if ($externalRuntime -and (-not $managedSelection -or -not $windowsPilot)) { throw 'Release-relative Docker startup is prohibited with external runtime.' }
  if ($windowsPilot) {
    # Start only the already provisioned container. Never create or replace a database on launch.
    try {
      if ($pilotContainerId -cnotmatch '^[a-f0-9]{64}$') {return $false}
      return (Invoke-ArsDockerProbe ('start '+$pilotContainerId) 20000).success
    } catch { return $false }
  }
  try {
    cmd /c "docker compose up -d" *> $null
    return ($LASTEXITCODE -eq 0)
  } catch {
    return $false
  }
}

function Test-PostgresAuth([string]$connectionString) {
  $previousDbUrl = $env:DATABASE_URL
  $env:DATABASE_URL = $connectionString
  $previousNativePreference = $null
  $hasNativePreference = $false

  if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
    $hasNativePreference = $true
    $previousNativePreference = $PSNativeCommandUseErrorActionPreference
    $PSNativeCommandUseErrorActionPreference = $false
  }

  try {
    & $arsNode -e "const { Client } = require('pg'); (async () => { const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000, query_timeout: 2000 }); await client.connect(); await client.query('SELECT 1'); await client.end(); })().catch(() => { process.exit(1); });" *> $null
    return ($LASTEXITCODE -eq 0)
  } catch {
    return $false
  } finally {
    $env:DATABASE_URL = $previousDbUrl
    if ($hasNativePreference) {
      $PSNativeCommandUseErrorActionPreference = $previousNativePreference
    }
  }
}

# Never silently start with demo login credentials or placeholder session secrets.
if (-not $DesktopLaunch -and -not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js is not installed or not on PATH. Install Node.js 22 LTS before starting ARS POS.'
}
if (-not (Test-Path 'node_modules')) {
  throw 'Node dependencies are missing. Run npm ci from the project folder first.'
}
$envLines = Get-Content -LiteralPath $configPath
$pilotLines=@($envLines | Where-Object { $_ -match '^ARS_WINDOWS_PILOT=' })
$windowsPilot=$pilotLines.Count -gt 0
if ($windowsPilot) {
  if ($pilotLines.Count -ne 1 -or $pilotLines[0] -cne 'ARS_WINDOWS_PILOT=1') { throw 'Invalid Windows pilot configuration.' }
  $passwordLines=@($envLines | Where-Object { $_ -match '^ARS_WINDOWS_DB_PASSWORD=' })
  if ($passwordLines.Count -ne 1 -or $passwordLines[0] -cnotmatch '^ARS_WINDOWS_DB_PASSWORD=[0-9a-f]{96}$') { throw 'Invalid pilot database credential.' }
  $password=$passwordLines[0].Substring('ARS_WINDOWS_DB_PASSWORD='.Length)
  if ((Get-DatabaseUrlFromEnvFile) -cne "postgresql://ars:$password@127.0.0.1:5433/hardware_pos_ars") { throw 'Pilot database configuration mismatch.' }
  Publish-ArsStartupStage 'docker'
  # A waking VM can be slow even answering "context show". An invalid or
  # non-local context still throws before any engine access.
  $contextDeadline=[Diagnostics.Stopwatch]::StartNew()
  $contextProgress=@{last=0;resumes=0}
  while (-not (Assert-ArsLocalDockerContext -AllowUnavailable)) {
    Update-ArsStartupWait $contextDeadline $contextProgress
    if ($contextDeadline.Elapsed.TotalSeconds -ge 90) {throw 'Local Docker context unavailable. No database changes were made.'}
    Start-Sleep -Milliseconds 750
  }
  # Do not inspect or start a container until the Docker engine is responsive.
  if (-not (Test-DockerDaemon)) {
    $null=Start-DockerDesktopIfAvailable
    $engineDeadline=[Diagnostics.Stopwatch]::StartNew()
    $engineProgress=@{last=0;resumes=0}
    while (-not (Test-DockerDaemon)) {
      Update-ArsStartupWait $engineDeadline $engineProgress
      if ($engineDeadline.Elapsed.TotalSeconds -ge 180) {throw 'Docker Desktop is not ready. Open Docker Desktop, wait for Engine running, then retry ARS. No database was created or replaced.'}
      Start-Sleep -Milliseconds 750
    }
  }
  # The engine can answer info before the VM's container inventory is
  # ready after hibernation. Wait without creating any resources.
  $inventoryDeadline=[Diagnostics.Stopwatch]::StartNew()
  $inventoryProgress=@{last=0;resumes=0}
  $db=Get-ArsPilotContainer
  while ($null -eq $db) {
    Update-ArsStartupWait $inventoryDeadline $inventoryProgress
    if ($inventoryDeadline.Elapsed.TotalSeconds -ge 120) {throw 'Existing ARS database container is unavailable. No database was created or replaced.'}
    Start-Sleep -Milliseconds 750
    $db=Get-ArsPilotContainer
  }
  $pilotContainerId=$db.Id
}

$jwtLine = $envLines | Where-Object { $_ -match '^\s*JWT_SECRET\s*=' } | Select-Object -First 1
$jwtValue = if ($jwtLine) { (($jwtLine -replace '^\s*JWT_SECRET\s*=\s*', '').Trim().Trim('"').Trim("'")) } else { '' }
if ($jwtValue.Length -lt 32 -or $jwtValue -match '(?i)replace.with|change.?me|example|password') {
  throw 'Set a strong random JWT_SECRET of at least 32 characters in .env.local before starting.'
}
Write-Host 'Employee credentials are managed in PostgreSQL; no role passwords are required in .env.local.'

Write-Host 'Checking database configuration...'
$dockerAvailable = $false

$dbUrl = Get-DatabaseUrlFromEnvFile
$dbReady = $false
Publish-ArsStartupStage 'database'
if ($windowsPilot) {
  # The exact registered local endpoint needs authentication, not an extra
  # Test-NetConnection process. A successful connection is followed by the
  # independent physical binding check below.
  $databaseDeadline=[Diagnostics.Stopwatch]::StartNew()
  $databaseProgress=@{last=0;resumes=0}
  $nextContainerCheck=0
  $verifiedRunning=$false
  $firstContainerObservation=$true
  while ($true) {
    $beforeResume=$databaseProgress.resumes
    Update-ArsStartupWait $databaseDeadline $databaseProgress
    if ($beforeResume -ne $databaseProgress.resumes) {$nextContainerCheck=0;$verifiedRunning=$false;$firstContainerObservation=$false}
    if ($databaseDeadline.Elapsed.TotalSeconds -ge 180) {throw 'PostgreSQL is not ready or the registered credentials were rejected. No replacement database was created.'}
    if ($databaseDeadline.Elapsed.TotalSeconds -ge $nextContainerCheck) {
      # Reuse the just-verified initial inspection for the fast path. On
      # every retry, fetch fresh state; authenticate and confirm again below.
      if ($firstContainerObservation) {
        $current=$db
        $firstContainerObservation=$false
        # Never start from an old stopped-state observation.
        if (-not $current.State.Running) {$current=Get-ArsPilotContainer $pilotContainerId}
      } else {$current=Get-ArsPilotContainer $pilotContainerId}
      $verifiedRunning=$false
      if ($null -ne $current) {
        if ($current.State.Paused) {throw 'The registered database is paused. Resume the existing container in Docker Desktop.'}
        if ($current.State.Running -and -not $current.State.Restarting) {$verifiedRunning=$true}
        elseif (-not $current.State.Restarting) {
          # Start only the exact inspected ID. A failed or timed-out start
          # is not proof it failed; re-inspect before trying again.
          $null=Try-StartDockerCompose
        }
      }
      $nextContainerCheck=$databaseDeadline.Elapsed.TotalSeconds+2
    }
    if ($verifiedRunning -and (Test-PostgresAuth $dbUrl)) {
      $confirmed=Get-ArsPilotContainer $pilotContainerId
      if ($null -ne $confirmed -and $confirmed.State.Running -and -not $confirmed.State.Restarting -and -not $confirmed.State.Paused) {break}
      $verifiedRunning=$false
      $nextContainerCheck=0
    }
    Start-Sleep -Milliseconds 500
  }
  $dbReady=$true
} elseif ($dbUrl) {
  try {
    $uri = [System.Uri]$dbUrl
    $dbHost = if ($uri.Host) { $uri.Host } else { '127.0.0.1' }
    $dbPort = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }

    if (Test-NetConnection -ComputerName $dbHost -Port $dbPort -InformationLevel Quiet -WarningAction SilentlyContinue) {
      if (Test-PostgresAuth $dbUrl) {
        $dbReady = $true
        $dockerAvailable = $false
        Write-Host "PostgreSQL is already reachable at ${dbHost}:${dbPort}. Skipping Docker startup..."
      }
    }
  } catch {
    $dbReady = $false
  }
}

if (-not $dbReady) {
  if (-not $dbUrl) {
    throw 'DATABASE_URL is missing in .env.local.'
  }
  try {
    $parsedUrl = [System.Uri]$dbUrl
    $dbHost = $parsedUrl.Host
  } catch {
    throw 'DATABASE_URL in .env.local is invalid.'
  }
  if ($dbHost -notin @('localhost', '127.0.0.1', '::1', '[::1]')) {
    throw 'Configured remote PostgreSQL is not reachable. Refusing to start unrelated local Docker database.'
  }
  Write-Host 'Starting local PostgreSQL container...'
  if (Try-StartDockerCompose) {
    $dockerAvailable = $true
  } else {
    Write-Warning 'Docker daemon is not running.'

    $dockerStarted = Start-DockerDesktopIfAvailable
    if ($dockerStarted) {
      Write-Host 'Waiting for Docker Desktop and postgres container to become ready...'
      if (Wait-ForDockerCompose) {
        $dockerAvailable = $true
      } else {
        Write-Warning 'Docker Desktop did not become ready in time.'
      }
    }
  }
}

if (-not $dockerAvailable -and -not $dbReady) {
  if (-not $dbUrl) {
    Write-Error 'DATABASE_URL is missing in .env.local. Start Docker Desktop or point DATABASE_URL to a running PostgreSQL instance.'
    exit 1
  }

  try {
    $uri = [System.Uri]$dbUrl
    $dbHost = if ($uri.Host) { $uri.Host } else { '127.0.0.1' }
    $dbPort = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }
  } catch {
    Write-Error 'DATABASE_URL in .env.local is invalid. Start Docker Desktop or fix DATABASE_URL.'
    exit 1
  }

  $dbReachable = Test-NetConnection -ComputerName $dbHost -Port $dbPort -InformationLevel Quiet -WarningAction SilentlyContinue
  if (-not $dbReachable) {
    Write-Error "PostgreSQL is not reachable at ${dbHost}:${dbPort}. Start Docker Desktop or start PostgreSQL manually, then re-run npm run local:start."
    exit 1
  }

  if (-not (Test-PostgresAuth $dbUrl)) {
    if (Try-StartDockerCompose) {
      Write-Host 'Docker postgres became available after fallback check. Continuing...'
    } else {
      Write-Error "PostgreSQL is reachable but DATABASE_URL authentication failed (invalid user/password or DB). Update DATABASE_URL in .env.local or start the Docker postgres container with expected credentials."
      exit 1
    }
  } else {
    Write-Host "Docker unavailable, but PostgreSQL is reachable at ${dbHost}:${dbPort}. Continuing without docker compose..."
  }
}

function Get-ArsDesktopReleaseReadiness([string]$Version, [int]$ProcessId) {
  $ErrorActionPreference='Continue'
  $PSNativeCommandUseErrorActionPreference=$false
  & $arsNode (Join-Path $scriptDir 'verify-installed-release-readiness.mjs') $Version $ProcessId 3000 --business *> $null
  return [int]$LASTEXITCODE
}
function Test-ArsBoundStartupIncident([int]$ProcessId) {
  if (-not $DesktopLaunch -or $RecoveryAuthorizationDigest -or -not $managedSelection -or $ProcessId -lt 1) {return $false}
  # Fast path for routine connection checks. Invalid or mismatched evidence
  # does not grant routing, and the ordinary startup checks still apply.
  if (-not (Test-Path -LiteralPath (Join-Path $runtimeRoot '.ars-writer-loss.json'))) {return $false}
  $entry=Join-Path $scriptDir 'verify-desktop-startup-incident.mjs'
  $savedPreference=$ErrorActionPreference
  try {
    $ErrorActionPreference='Continue'
    $PSNativeCommandUseErrorActionPreference=$false
    $raw=@(& $arsNode $entry $runtimeRoot ([string]$ProcessId) 2>$null)
    $code=$LASTEXITCODE
  } finally {$ErrorActionPreference=$savedPreference}
  if ($code -ne 0 -or $raw.Count -ne 1) {return $false}
  try {
    $incident=$raw[0]|ConvertFrom-Json
    return ($incident.schema -eq 1 -and $incident.state -ceq 'desktop-incident-navigation' -and $incident.pid -eq $ProcessId -and $incident.incidentDigest -cmatch '^[a-f0-9]{64}$' -and $incident.startupAllowed -eq $false -and $incident.recoveryAllowed -eq $false)
  } catch {return $false}
}
function Assert-ArsExistingDesktopIdentity($Record, [string]$Digest, $Owner) {
  $Owner.Refresh()
  $current=Get-Item -LiteralPath $recordPath -Force
  $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
  if ($Owner.HasExited -or $Owner.ProcessName -ine 'node' -or
      $Record.schema -ne 1 -or $Record.project -ine (Get-Location).Path -or
      $Record.pid -ne $Owner.Id -or $Record.startedUtc -cne $Owner.StartTime.ToUniversalTime().Ticks.ToString() -or
      $current.PSIsContainer -or $current.Length -lt 1 -or $current.Length -gt 8192 -or
      ($current.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      (Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $Digest -or
      $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $Owner.Id -or $listeners[0].LocalAddress -cne '127.0.0.1') {
    throw 'Existing POS identity changed or is not verified. No process was stopped.'
  }
}

if ($DesktopLaunch) {
  $version=(Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
  if ($version -isnot [string] -or $version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$') {
    throw 'Installed release version cannot be verified.'
  }
  $controlDir=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\desktop-control'
  $recordPath=Join-Path $controlDir 'instance.json'
}

$portProcess = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty OwningProcess

if ($portProcess) {
  if ($DesktopLaunch) {
    if ($RecoveryAuthorizationDigest) {throw 'Recovery launch requires a stopped application. No process was stopped.'}
    if (-not (Test-Path -LiteralPath $recordPath -PathType Leaf)) {
      throw "Port 3000 is already in use by PID $portProcess. No registered POS process record was found. No process was stopped. Contact RS Nextward support."
    }
    $file=Get-Item -LiteralPath $recordPath -Force
    if ($file.PSIsContainer -or $file.Length -lt 1 -or $file.Length -gt 8192 -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw 'Existing POS process record cannot be verified. No process was stopped.'
    }
    $existingDigest=(Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash
    $existing=Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    try {
    $owner=Get-Process -Id $portProcess -ErrorAction Stop
    Assert-ArsExistingDesktopIdentity $existing $existingDigest $owner
    # Only a temporary readiness failure is retryable. Never open a
    # different release, start another writer, or kill an unknown listener.
    $reopenDeadline=[Diagnostics.Stopwatch]::StartNew()
    $reopenProgress=@{last=0;resumes=0}
    while ($true) {
      Update-ArsStartupWait $reopenDeadline $reopenProgress
      if ($reopenDeadline.Elapsed.TotalSeconds -ge 180) {break}
      Assert-ArsExistingDesktopIdentity $existing $existingDigest $owner
      $existingReadiness=Get-ArsDesktopReleaseReadiness $version $owner.Id
      if ($existingReadiness -eq 0) {
        Assert-ArsExistingDesktopIdentity $existing $existingDigest $owner
        # Desktop host errors are intentionally not caught as port conflicts.
        Publish-ArsStartupStage 'window'
        Open-ArsDesktopWindow $owner.Id $existing.startedUtc
        return
      }
      if ($existingReadiness -eq 2 -and (Test-ArsBoundStartupIncident $owner.Id)) {
        Assert-ArsExistingDesktopIdentity $existing $existingDigest $owner
        Publish-ArsStartupStage 'recovery'
        if ($ownsLaunch) {$launchMutex.ReleaseMutex();$ownsLaunch=$false}
        if ($coordinated) {throw 'Retained incident requires dedicated recovery review.'}
        & (Join-Path $scriptDir 'show-windows-recovery-center.ps1')
        return
      }
      if ($existingReadiness -ne 2) {
        throw 'The running POS does not match the expected release or readiness identity. No process was stopped. Contact RS Nextward support.'
      }
      Start-Sleep -Seconds 1
    }
    throw 'ARS POS is already running but is not ready yet. No process was stopped or restarted. Try opening again after it is ready; contact support if this persists.'
    } catch {
      # Re-observe the exact retained session. The following ordinary path
      # still verifies the checkpoint, registration and database exclusion.
      . (Join-Path $scriptDir 'windows-desktop-restart-review.ps1')
      if (-not $managedSelection -or -not (Test-ArsVanishedDesktopListener $existing $recordPath $existingDigest (Get-Location).Path $portProcess)) {throw}
      Write-Host 'Previous POS listener exited. Reviewing retained session before startup.'
    }
  } else {
    throw "Port 3000 is already in use by PID $portProcess. Close the existing process yourself if appropriate; no process was stopped."
  }
}

# A successful Docker startup does not prove credentials match the configured DB.
$dbUrl = Get-DatabaseUrlFromEnvFile
if (-not ($windowsPilot -and $dbReady -and $managedSelection) -and -not (Test-PostgresAuth $dbUrl)) {
  throw 'PostgreSQL authentication failed. Confirm DATABASE_URL credentials and Windows port (Docker Compose default: 5433).'
}
Publish-ArsStartupStage 'verify'
if ($managedSelection) {
  # Recheck the registered physical database before launching the server.
  & (Join-Path $scriptDir 'windows-database-binding.ps1') | Out-Null
}
Write-Host 'Database connection verified. Starting application...'
Write-Host 'Open http://localhost:3000 after the server reports ready.'
if ($DesktopLaunch) {
  # Desktop business use runs only a prepared production build, never a development server.
  if (-not (Test-Path 'dist/server.cjs' -PathType Leaf) -or -not (Test-Path 'dist/index.html' -PathType Leaf)) {
    throw 'Production build is missing. Run npm run build during approved installation or update preparation.'
  }
  if ($managedSelection) {
    # dotenv must load the exact permanent credentials, not inherited values.
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    Remove-Item Env:JWT_SECRET -ErrorAction SilentlyContinue
  }
  $env:NODE_ENV = 'production'
  $env:ARS_LISTEN_HOST = '127.0.0.1'
  $env:PORT = '3000'
  $env:CORS_ALLOWED_ORIGINS = 'http://localhost:3000'
  New-Item -ItemType Directory -Path $controlDir -Force | Out-Null
  if ((Get-Item -LiteralPath $controlDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected desktop control directory.' }
  if (Test-Path -LiteralPath $recordPath) {
    # Completed versioned releases use their own signed checkpoint reviewer.
    # Repair/cloud incidents continue to require their dedicated workflow.
    $versionedRestart=Test-Path -LiteralPath (Join-Path $controlDir 'installed-selected-release.json')
    if (-not $managedSelection -or $RecoveryAuthorizationDigest -or (Test-Path -LiteralPath (Join-Path $controlDir 'repair-operational-authorization.json')) -or (Test-Path -LiteralPath (Join-Path $controlDir 'cloud-operational-restart.json'))) {
      throw 'Previous desktop control record exists. Verify previous shutdown with RS Nextward support before restarting.'
    }
    . (Join-Path $scriptDir 'windows-desktop-restart-review.ps1')
    Publish-ArsStartupStage 'recovery'
    try {
      Complete-ArsVerifiedDesktopRestart (Get-Location).Path $statePath $version -Managed:$versionedRestart
    } catch {
      # Only a typed refusal from the protected reviewer can route directly.
      # Release the launcher mutex before opening the read-only maintenance UI;
      # the review acquires its own mutex and must reverify all evidence.
      $blockedCode=$_.Exception.Data['ArsDesktopRestartBlockedCode']
      if ($blockedCode -ceq 'ARS-DESKTOP-CHECKPOINT-MISSING') {
        $arsFailureStage='missing-checkpoint'
        throw
      }
      if ($blockedCode -cnotin @('ARS-DESKTOP-CHECKPOINT-BUSY','ARS-DESKTOP-COMMIT-INTENT')) {throw}
      if ($ownsLaunch) {$launchMutex.ReleaseMutex();$ownsLaunch=$false}
      & (Join-Path $scriptDir 'windows-maintenance-center.ps1')
      return
    }
    if (Test-Path -LiteralPath $recordPath) {throw 'Previous desktop control record remains; startup blocked.'}
  }
  if ($arsConfigGuard) {
    # Check again at the last boundary even with an older resolver.
    $arsFailureStage='config-mismatch'
    $currentReceipt=Get-Content -LiteralPath (Join-Path $controlDir 'installed-operational-release.json') -Raw | ConvertFrom-Json
    $arsConfigGuard.Position=0
    $configHash=(Get-FileHash -InputStream $arsConfigGuard -Algorithm SHA256).Hash
    if ($configPath -ine $guardPath -or $currentReceipt.runtimeConfigDigest -cnotmatch '^[a-f0-9]{64}$' -or $currentReceipt.runtimeConfigDigest -ine $configHash) {
      throw 'ARS_CONFIG_REVIEW: Configuration changed before launch. No new server was started. Contact RS Nextward support.'
    }
  }
  $arsFailureStage='server-start'
  Publish-ArsStartupStage 'server'
  $pipeName='ars-pos-'+[guid]::NewGuid().ToString('N')
  $bytes=New-Object byte[] 32
  $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $secret=[BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
  # DPAPI protects the stored token for the current Windows account.
  $secure=ConvertTo-SecureString $secret -AsPlainText -Force
  $encrypted=ConvertFrom-SecureString $secure
  $env:ARS_DESKTOP_SHUTDOWN_PIPE='\\.\pipe\'+$pipeName
  $env:ARS_DESKTOP_SHUTDOWN_SECRET=$secret
  $previousPreparation=[Environment]::GetEnvironmentVariable('ARS_INTERRUPTED_READINESS_PREPARATION','Process')
  try {
  if ($InterruptedReadinessPreparationDigest) {$env:ARS_INTERRUPTED_READINESS_PREPARATION=$InterruptedReadinessPreparationDigest}
  else {[Environment]::SetEnvironmentVariable('ARS_INTERRUPTED_READINESS_PREPARATION',$null,'Process')}
  $process = Start-Process -FilePath $arsNode -ArgumentList 'dist/server.cjs' -WindowStyle Hidden -PassThru
  } finally {
    [Environment]::SetEnvironmentVariable('ARS_INTERRUPTED_READINESS_PREPARATION',$previousPreparation,'Process')
    Remove-Item Env:ARS_DESKTOP_SHUTDOWN_PIPE -ErrorAction SilentlyContinue
    Remove-Item Env:ARS_DESKTOP_SHUTDOWN_SECRET -ErrorAction SilentlyContinue
  }
  $record=[ordered]@{schema=1;project=(Get-Location).Path;pid=$process.Id;startedUtc=$process.StartTime.ToUniversalTime().Ticks.ToString();pipe=$pipeName;protectedSecret=$encrypted}
  $stream=[IO.File]::Open($recordPath,[IO.FileMode]::CreateNew)
  try {
    $encoded=[Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json))
    $stream.Write($encoded,0,$encoded.Length)
    $stream.Flush($true)
  } finally { $stream.Dispose() }

  $arsFailureStage='awaiting-ready'
  $recordDigest=(Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash
  $deadline = [Diagnostics.Stopwatch]::StartNew()
  while ($deadline.Elapsed.TotalSeconds -lt 150) {
    $process.Refresh()
    if ($process.HasExited) {
      $firstCheckpoint=Join-Path $controlDir ('session-checkpoint-'+$pipeName.Substring(8)+'.json')
      if (-not (Test-Path -LiteralPath $firstCheckpoint -PathType Leaf)) {
        $arsFailureStage='exit-no-checkpoint'
        throw 'ARS stopped before readiness. No matching checkpoint was found. Keep the session record for support review.'
      }
      $arsFailureStage='exit-before-ready'
      throw 'ARS application exited before it became ready. Contact RS Nextward support.'
    }
    # Only a temporary unavailable/503 response may be retried. A wrong
    # release, wrong PID or malformed response is an immediate failure.
    # Windows PowerShell 5.1 promotes native stderr to terminating errors
    # with Stop, even for the verifier's deliberate retryable exit code 2.
    $savedReadinessPreference=$ErrorActionPreference
    try {
      $ErrorActionPreference='Continue'
      if ($RecoveryAuthorizationDigest) {& $arsNode (Join-Path $scriptDir 'verify-installed-release-readiness.mjs') $version $process.Id *> $null}
      else {& $arsNode (Join-Path $scriptDir 'verify-installed-release-readiness.mjs') $version $process.Id 3000 --business *> $null}
      $readinessExit=$LASTEXITCODE
    } finally { $ErrorActionPreference=$savedReadinessPreference }
    if ($readinessExit -eq 0) {
      $process.Refresh()
      $listeners=@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
      $currentRecord=Get-Item -LiteralPath $recordPath -Force
      if ($process.HasExited -or $listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $process.Id -or $currentRecord.PSIsContainer -or ($currentRecord.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $recordPath -Algorithm SHA256).Hash -cne $recordDigest -or $process.StartTime.ToUniversalTime().Ticks.ToString() -cne $record.startedUtc) {
        throw 'Managed POS identity changed during startup. No process was stopped.'
      }
      $arsFailureStage='desktop-window'
      if ($arsConfigGuard) {$arsConfigGuard.Dispose();$arsConfigGuard=$null}
      Publish-ArsStartupStage 'window'
      if (-not $RecoveryAuthorizationDigest) {Open-ArsDesktopWindow $process.Id $record.startedUtc -RequireNewWindow}
      return
    }
    if ($readinessExit -eq 2 -and (Test-ArsBoundStartupIncident $process.Id)) {
      Assert-ArsExistingDesktopIdentity $record $recordDigest $process
      Publish-ArsStartupStage 'recovery'
      if ($ownsLaunch) {$launchMutex.ReleaseMutex();$ownsLaunch=$false}
      if ($coordinated) {throw 'Retained incident requires dedicated recovery review.'}
      & (Join-Path $scriptDir 'show-windows-recovery-center.ps1')
      return
    }
    if ($readinessExit -ne 2) { throw 'POS readiness does not match the expected release or process. No process was stopped.' }
    Start-Sleep -Seconds 1
  }
  throw 'ARS could not confirm readiness. The application may still be starting; no process was stopped. Contact support if the problem persists.'
} else {
  npm run dev
}
} catch {
  if ($coordinated) {Publish-ArsStartupStage 'failed';throw}
  if ($DesktopLaunch) {
    Add-Type -AssemblyName System.Windows.Forms
    Publish-ArsStartupStage 'failed'
    if (Get-Command Write-ArsDesktopFailure -ErrorAction SilentlyContinue) {Write-ArsDesktopFailure 'desktop-start' $arsFailureStage}
    [void][System.Windows.Forms.MessageBox]::Show($_.Exception.Message, 'ARS Distributor POS', 'OK', 'Error')
    exit 1
  }
  throw
} finally {
  if ($arsConfigGuard) {$arsConfigGuard.Dispose()}
  if ($ownsLaunch -and $launchMutex) { $launchMutex.ReleaseMutex() }
  if ($launchMutex) { $launchMutex.Dispose() }
}
