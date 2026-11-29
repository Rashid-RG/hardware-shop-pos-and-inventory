# Read Windows interface counters; failures never block installation.
function Get-ArsNetworkReceivedBytes {
 try {
  $adapters=@(Get-NetAdapter -Physical -ErrorAction Stop | Where-Object { $_.Status -eq 'Up' })
  if ($adapters.Count -eq 0) { return $null }
  $sum=[decimal]0
  foreach ($adapter in $adapters) {
   $stats=Get-NetAdapterStatistics -Name $adapter.Name -ErrorAction Stop
   $sum+=[decimal]$stats.ReceivedBytes
  }
  return $sum
 } catch { return $null }
}
# Run long, fixed setup commands while the graphical thread pumps messages.
# No arbitrary shell text, no secret-bearing command arguments, no forced cancellation.
function Invoke-ArsSetupStage([string]$stage) {
 $processInfo=New-Object Diagnostics.ProcessStartInfo
 $processInfo.WorkingDirectory=$root
 if ($stage -in @('prepare-downloads','dependencies','build','prepare-postgres')) {
  if (-not $script:arsNodeExecutable -or -not (Test-Path -LiteralPath $script:arsNodeExecutable -PathType Leaf) -or -not (Test-Path -LiteralPath $script:arsNpmExecutable -PathType Leaf)) { throw ('Verified Node.js runtime is unavailable. Stage: '+$stage) }
  $processInfo.EnvironmentVariables['PATH']=(Split-Path -Parent $script:arsNodeExecutable)+';'+$env:Path
 }
 $processInfo.UseShellExecute=$false
 $processInfo.CreateNoWindow=$true
 switch ($stage) {
  'prerequisite-node' {
   $processInfo.FileName=(Get-Command winget.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Path
   $processInfo.Arguments='install --id OpenJS.NodeJS.22 --exact --source winget --interactive'
   $processInfo.CreateNoWindow=$false
  }
  'prerequisite-docker' {
   $processInfo.FileName=(Get-Command winget.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Path
   $processInfo.Arguments='install --id Docker.DockerDesktop --exact --source winget --interactive'
   $processInfo.CreateNoWindow=$false
  }
  'prepare-downloads' {
   $processInfo.FileName=Join-Path $env:SystemRoot 'System32\cmd.exe'
   $processInfo.Arguments='/d /c npm.cmd --silent run installer:prepare'
   $processInfo.RedirectStandardOutput=$true
  }
  'dependencies' {
   $processInfo.FileName=Join-Path $env:SystemRoot 'System32\cmd.exe'
   $processInfo.Arguments='/d /c npm.cmd ci --include=dev --prefer-offline --cache .installer-cache/npm'
   if (Test-Path -LiteralPath (Join-Path $root 'installer-runtime/offline-npm')) {
    $processInfo.Arguments='/d /c npm.cmd ci --include=dev --offline --no-audit --no-fund --cache .installer-cache/npm'
   }
  }
  'build' {
   $processInfo.FileName=Join-Path $env:SystemRoot 'System32\cmd.exe'
   $processInfo.Arguments='/d /c npm.cmd run build'
  }
  'prepare-postgres' {
   $processInfo.FileName=$script:arsNodeExecutable
   $processInfo.Arguments='scripts/prepare-offline-postgres.mjs --prepare'
   $processInfo.RedirectStandardError=$true
  }
  'database' {
   $processInfo.FileName=(Get-Command docker.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Path
   $processInfo.Arguments='compose -p ars-windows-pilot --env-file .env.local -f scripts/windows-pilot-compose.yml up -d --wait'
   if (Test-Path -LiteralPath (Join-Path $root 'installer-runtime/offline-postgres')) {
    $metadata=Get-Content -LiteralPath (Join-Path $root 'installer-runtime/offline-postgres/postgres-image.json') -Raw | ConvertFrom-Json
    if ($metadata.imageId -cnotmatch '^sha256:[a-f0-9]{64}
  }
  default { throw 'Unknown installation stage.' }
 }
 $activity=switch ($stage) {
  'prerequisite-node' { 'Downloading and installing Node.js' }
  'prerequisite-docker' { 'Downloading and installing Docker Desktop' }
  'prepare-downloads' { 'Downloading and verifying individual application packages' }
  'dependencies' { 'Installing application packages from verified cache where available' }
  'build' { 'Preparing application files' }
  'prepare-postgres' { 'Verifying bundled PostgreSQL image if present' }
  'database' { 'Downloading PostgreSQL if needed and checking database readiness' }
 }
 $script:progressText.Text=$activity
 # Compose 2.24 supports plain progress output, but not a guaranteed byte telemetry API.
 # Measure actual received bytes on active physical network interfaces instead.
 # This is explicitly computer-wide traffic, not a claimed per-package download size.
 $measureNetwork=$stage -in @('dependencies','database','prerequisite-node','prerequisite-docker')
 $baseline=$null
 $lastBytes=$null
 $lastSample=0.0
 if ($measureNetwork) {
  $baseline=Get-ArsNetworkReceivedBytes
  $lastBytes=$baseline
 }
 # Resolve and validate the executable before entering the Windows process API.
 $executable=$processInfo.FileName
 if (-not [IO.Path]::IsPathRooted($executable) -or -not (Test-Path -LiteralPath $executable -PathType Leaf)) {
  throw ('Required executable is unavailable. Stage: '+$stage+' | Executable: '+$executable)
 }
 if (-not (Test-Path -LiteralPath $processInfo.WorkingDirectory -PathType Container)) {
  throw ('Installation working directory is unavailable. Stage: '+$stage)
 }
 try { $process=[Diagnostics.Process]::Start($processInfo) }
 catch {
  throw ('Windows could not launch the required executable. Stage: '+$stage+' | Executable: '+$executable+' | '+$_.Exception.GetBaseException().Message)
 }
 if (-not $process) { throw ('Could not start installation stage: '+$stage+' | Executable: '+$executable) }
 try {
  $script:stageActivity.Style='Marquee'
  $script:stageActivity.MarqueeAnimationSpeed=30
  $started=[Diagnostics.Stopwatch]::StartNew()
  $postgresError=$null
  if ($stage -eq 'prepare-postgres') { $postgresError=$process.StandardError.ReadToEndAsync() }
  $lineTask=$null
  if ($stage -eq 'prepare-downloads') { $lineTask=$process.StandardOutput.ReadLineAsync() }
  while ($true) {
   $exited=$process.WaitForExit(100)
   if ($stage -eq 'prepare-downloads') {
    while ($null -ne $lineTask -and $lineTask.IsCompleted) {
     $line=$lineTask.GetAwaiter().GetResult()
     if ($null -eq $line) { $lineTask=$null; break }
     try {
      if (-not $line.StartsWith('ARS_DOWNLOAD ')) { throw 'Not a progress event' }
      $event=$line.Substring(13) | ConvertFrom-Json -ErrorAction Stop
      if ($event.state -eq 'downloading' -or $event.state -eq 'verified' -or $event.state -eq 'cached') {
       $script:progressText.Text=('Package {0}/{1}: {2}' -f $event.index,$event.count,$event.package)
       if ($null -ne $event.total -and $event.total -gt 0) {
        $script:stageActivity.Style='Blocks'
        $script:stageActivity.Value=[int][Math]::Min(100,[Math]::Max(0,[Math]::Floor(100*$event.received/$event.total)))
        $script:elapsedText.Text=('{0:N2}/{1:N2} MiB | {2:N2} MiB/s' -f ($event.received/1MB),($event.total/1MB),($event.speed/1MB))
       } else {
        $script:stageActivity.Style='Marquee'
        $script:elapsedText.Text=('{0:N2} MiB received | total unknown' -f ($event.received/1MB))
       }
      } elseif ($event.state -eq 'cache-imported') {
       $script:progressText.Text='Importing verified packages into npm cache'
       $script:stageActivity.Style='Blocks'
       $script:stageActivity.Value=[int][Math]::Floor(100*$event.index/$event.count)
      } elseif ($event.state -eq 'retry') {
       $script:stageActivity.Style='Marquee'
       $script:elapsedText.Text='Retrying interrupted or failed package download'
      }
     } catch { }
     $lineTask=$process.StandardOutput.ReadLineAsync()
     [Windows.Forms.Application]::DoEvents()
    }
   }
   if ($exited -and $null -eq $lineTask) { break }
   if ($stage -ne 'prepare-downloads' -and (-not $measureNetwork -or $null -eq $baseline -or $lastSample -eq 0)) {
    $script:elapsedText.Text=('Current task running: {0:mm\:ss} elapsed' -f $started.Elapsed)
   }
   if ($measureNetwork -and $null -ne $baseline -and ($started.Elapsed.TotalSeconds-$lastSample) -ge 1) {
    $now=Get-ArsNetworkReceivedBytes
    $seconds=$started.Elapsed.TotalSeconds
    if ($null -ne $now -and $now -ge $lastBytes -and $now -ge $baseline) {
     $rate=($now-$lastBytes)/($seconds-$lastSample)
     $script:elapsedText.Text=('Elapsed {0:mm\:ss} | PC received {1:N1} MiB | {2:N2} MiB/s (all traffic)' -f $started.Elapsed,(($now-$baseline)/1MB),($rate/1MB))
    } else { $baseline=$null }
    $lastBytes=$now
    $lastSample=$seconds
   }
   [Windows.Forms.Application]::DoEvents()
  }
  if ($process.ExitCode -ne 0) {
   $reason=switch ($stage) {
    'prerequisite-node' { 'Node.js installation did not finish. Check the publisher installer and internet connection.' }
    'prerequisite-docker' { 'Docker Desktop installation did not finish. Check the publisher installer and restart Windows if requested.' }
    'prepare-downloads' { 'Verified package preparation failed. Check the connection and retry without bypassing verification.' }
    'dependencies' { 'Application dependencies could not be downloaded or installed. Check your internet connection and available disk space.' }
    'build' { 'Application preparation failed. Contact RS Nextward support before retrying.' }
    'prepare-postgres' { 'Bundled PostgreSQL verification failed. Contact RS Nextward support.' }
    'database' { 'PostgreSQL preparation did not finish. Check Docker Desktop is running in Linux mode. Do not purge data or delete containers.' }
   }
   if ($postgresError) {
    $detail=$postgresError.GetAwaiter().GetResult()
    $detail=($detail -split '\r?\n' | Where-Object { $_ -match '^Error: ' } | Select-Object -First 1)
    if ($detail) { $reason+=' '+$detail.Substring(0,[Math]::Min(300,$detail.Length)) }
   }
   throw ($reason+' Existing files and data have been retained. Contact support before retrying an incomplete installation. Reference: '+$stage+' / '+$process.ExitCode)
  }
 } finally {
  $script:stageActivity.Style='Blocks'
  $script:stageActivity.Value=0
  $script:elapsedText.Text=''
  $process.Dispose()
  [Windows.Forms.Application]::DoEvents()
 }
}
 -or $metadata.tag -cne ('rs-nextward/ars-postgres:16-'+$metadata.imageId.Substring(7))) { throw 'Invalid dedicated PostgreSQL image metadata.' }
    $processInfo.EnvironmentVariables['ARS_WINDOWS_POSTGRES_IMAGE']=$metadata.tag
    $processInfo.Arguments+=' --pull never'
   } else { $processInfo.EnvironmentVariables['ARS_WINDOWS_POSTGRES_IMAGE']='postgres:16-alpine' }
  }
  default { throw 'Unknown installation stage.' }
 }
 $activity=switch ($stage) {
  'prerequisite-node' { 'Downloading and installing Node.js' }
  'prerequisite-docker' { 'Downloading and installing Docker Desktop' }
  'prepare-downloads' { 'Downloading and verifying individual application packages' }
  'dependencies' { 'Installing application packages from verified cache where available' }
  'build' { 'Preparing application files' }
  'prepare-postgres' { 'Verifying bundled PostgreSQL image if present' }
  'database' { 'Downloading PostgreSQL if needed and checking database readiness' }
 }
 $script:progressText.Text=$activity
 # Compose 2.24 supports plain progress output, but not a guaranteed byte telemetry API.
 # Measure actual received bytes on active physical network interfaces instead.
 # This is explicitly computer-wide traffic, not a claimed per-package download size.
 $measureNetwork=$stage -in @('dependencies','database','prerequisite-node','prerequisite-docker')
 $baseline=$null
 $lastBytes=$null
 $lastSample=0.0
 if ($measureNetwork) {
  $baseline=Get-ArsNetworkReceivedBytes
  $lastBytes=$baseline
 }
 # Resolve and validate the executable before entering the Windows process API.
 $executable=$processInfo.FileName
 if (-not [IO.Path]::IsPathRooted($executable) -or -not (Test-Path -LiteralPath $executable -PathType Leaf)) {
  throw ('Required executable is unavailable. Stage: '+$stage+' | Executable: '+$executable)
 }
 if (-not (Test-Path -LiteralPath $processInfo.WorkingDirectory -PathType Container)) {
  throw ('Installation working directory is unavailable. Stage: '+$stage)
 }
 try { $process=[Diagnostics.Process]::Start($processInfo) }
 catch {
  throw ('Windows could not launch the required executable. Stage: '+$stage+' | Executable: '+$executable+' | '+$_.Exception.GetBaseException().Message)
 }
 if (-not $process) { throw ('Could not start installation stage: '+$stage+' | Executable: '+$executable) }
 try {
  $script:stageActivity.Style='Marquee'
  $script:stageActivity.MarqueeAnimationSpeed=30
  $started=[Diagnostics.Stopwatch]::StartNew()
  $lineTask=$null
  if ($stage -eq 'prepare-downloads') { $lineTask=$process.StandardOutput.ReadLineAsync() }
  while ($true) {
   $exited=$process.WaitForExit(100)
   if ($stage -eq 'prepare-downloads') {
    while ($null -ne $lineTask -and $lineTask.IsCompleted) {
     $line=$lineTask.GetAwaiter().GetResult()
     if ($null -eq $line) { $lineTask=$null; break }
     try {
      if (-not $line.StartsWith('ARS_DOWNLOAD ')) { throw 'Not a progress event' }
      $event=$line.Substring(13) | ConvertFrom-Json -ErrorAction Stop
      if ($event.state -eq 'downloading' -or $event.state -eq 'verified' -or $event.state -eq 'cached') {
       $script:progressText.Text=('Package {0}/{1}: {2}' -f $event.index,$event.count,$event.package)
       if ($null -ne $event.total -and $event.total -gt 0) {
        $script:stageActivity.Style='Blocks'
        $script:stageActivity.Value=[int][Math]::Min(100,[Math]::Max(0,[Math]::Floor(100*$event.received/$event.total)))
        $script:elapsedText.Text=('{0:N2}/{1:N2} MiB | {2:N2} MiB/s' -f ($event.received/1MB),($event.total/1MB),($event.speed/1MB))
       } else {
        $script:stageActivity.Style='Marquee'
        $script:elapsedText.Text=('{0:N2} MiB received | total unknown' -f ($event.received/1MB))
       }
      } elseif ($event.state -eq 'cache-imported') {
       $script:progressText.Text='Importing verified packages into npm cache'
       $script:stageActivity.Style='Blocks'
       $script:stageActivity.Value=[int][Math]::Floor(100*$event.index/$event.count)
      } elseif ($event.state -eq 'retry') {
       $script:stageActivity.Style='Marquee'
       $script:elapsedText.Text='Retrying interrupted or failed package download'
      }
     } catch { }
     $lineTask=$process.StandardOutput.ReadLineAsync()
     [Windows.Forms.Application]::DoEvents()
    }
   }
   if ($exited -and $null -eq $lineTask) { break }
   if ($stage -ne 'prepare-downloads' -and (-not $measureNetwork -or $null -eq $baseline -or $lastSample -eq 0)) {
    $script:elapsedText.Text=('Current task running: {0:mm\:ss} elapsed' -f $started.Elapsed)
   }
   if ($measureNetwork -and $null -ne $baseline -and ($started.Elapsed.TotalSeconds-$lastSample) -ge 1) {
    $now=Get-ArsNetworkReceivedBytes
    $seconds=$started.Elapsed.TotalSeconds
    if ($null -ne $now -and $now -ge $lastBytes -and $now -ge $baseline) {
     $rate=($now-$lastBytes)/($seconds-$lastSample)
     $script:elapsedText.Text=('Elapsed {0:mm\:ss} | PC received {1:N1} MiB | {2:N2} MiB/s (all traffic)' -f $started.Elapsed,(($now-$baseline)/1MB),($rate/1MB))
    } else { $baseline=$null }
    $lastBytes=$now
    $lastSample=$seconds
   }
   [Windows.Forms.Application]::DoEvents()
  }
  if ($process.ExitCode -ne 0) {
   $reason=switch ($stage) {
    'prerequisite-node' { 'Node.js installation did not finish. Check the publisher installer and internet connection.' }
    'prerequisite-docker' { 'Docker Desktop installation did not finish. Check the publisher installer and restart Windows if requested.' }
    'prepare-downloads' { 'Verified package preparation failed. Check the connection and retry without bypassing verification.' }
    'dependencies' { 'Application dependencies could not be downloaded or installed. Check your internet connection and available disk space.' }
    'build' { 'Application preparation failed. Contact RS Nextward support before retrying.' }
    'prepare-postgres' { 'Bundled PostgreSQL verification failed. Contact RS Nextward support.' }
    'database' { 'PostgreSQL preparation did not finish. Check Docker Desktop is running in Linux mode. Do not purge data or delete containers.' }
   }
   throw ($reason+' Existing files and data have been retained. Contact support before retrying an incomplete installation. Reference: '+$stage+' / '+$process.ExitCode)
  }
 } finally {
  $script:stageActivity.Style='Blocks'
  $script:stageActivity.Value=0
  $script:elapsedText.Text=''
  $process.Dispose()
  [Windows.Forms.Application]::DoEvents()
 }
}
