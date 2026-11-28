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
 $process=[Diagnostics.Process]::Start($processInfo)
 if (-not $process) { throw 'Could not start installation stage.' }
 try {
  $script:stageActivity.Style='Marquee'
  $script:stageActivity.MarqueeAnimationSpeed=30
  $started=[Diagnostics.Stopwatch]::StartNew()
  while (-not $process.WaitForExit(100)) {
   $script:elapsedText.Text=('Current task running: {0:mm\:ss} elapsed' -f $started.Elapsed)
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
