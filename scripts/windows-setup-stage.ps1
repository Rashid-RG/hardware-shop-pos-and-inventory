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
 $processInfo.UseShellExecute=$false
 $processInfo.CreateNoWindow=$true
 switch ($stage) {
  'prerequisite-node' {
   $processInfo.FileName=(Get-Command winget.exe -CommandType Application -ErrorAction Stop).Source
   $processInfo.Arguments='install --id OpenJS.NodeJS.22 --exact --source winget --interactive'
   $processInfo.CreateNoWindow=$false
  }
  'prerequisite-docker' {
   $processInfo.FileName=(Get-Command winget.exe -CommandType Application -ErrorAction Stop).Source
   $processInfo.Arguments='install --id Docker.DockerDesktop --exact --source winget --interactive'
   $processInfo.CreateNoWindow=$false
  }
  'dependencies' {
   $processInfo.FileName=Join-Path $env:SystemRoot 'System32\cmd.exe'
   $processInfo.Arguments='/d /c npm.cmd ci --include=dev'
  }
  'build' {
   $processInfo.FileName=Join-Path $env:SystemRoot 'System32\cmd.exe'
   $processInfo.Arguments='/d /c npm.cmd run build'
  }
  'database' {
   $processInfo.FileName=(Get-Command docker.exe -CommandType Application -ErrorAction Stop).Source
   $processInfo.Arguments='compose -p ars-windows-pilot --env-file .env.local -f scripts/windows-pilot-compose.yml up -d --wait'
  }
  default { throw 'Unknown installation stage.' }
 }
 $activity=switch ($stage) {
  'prerequisite-node' { 'Downloading and installing Node.js' }
  'prerequisite-docker' { 'Downloading and installing Docker Desktop' }
  'dependencies' { 'Downloading and installing application packages' }
  'build' { 'Preparing application files' }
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
 $process=[Diagnostics.Process]::Start($processInfo)
 if (-not $process) { throw 'Could not start installation stage.' }
 try {
  $script:stageActivity.Style='Marquee'
  $script:stageActivity.MarqueeAnimationSpeed=30
  $started=[Diagnostics.Stopwatch]::StartNew()
  while (-not $process.WaitForExit(100)) {
   if (-not $measureNetwork -or $null -eq $baseline -or $lastSample -eq 0) {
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
    'dependencies' { 'Application dependencies could not be downloaded or installed. Check your internet connection and available disk space.' }
    'build' { 'Application preparation failed. Contact RS Nextward support before retrying.' }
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
