# Read-only Docker probes: isolate stderr from PowerShell 5.1 native error handling.
function Invoke-ArsDockerProbe([string]$arguments) {
 $exe=(Get-Command docker.exe -CommandType Application -ErrorAction Stop).Source
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$exe
 $info.Arguments=$arguments
 $info.UseShellExecute=$false
 $info.CreateNoWindow=$true
 $info.RedirectStandardOutput=$true
 $info.RedirectStandardError=$true
 $process=[Diagnostics.Process]::Start($info)
 try {
  $out=$process.StandardOutput.ReadToEndAsync()
  $err=$process.StandardError.ReadToEndAsync()
  $clock=[Diagnostics.Stopwatch]::StartNew()
  while (-not $process.WaitForExit(100)) {
   if ($script:progressForm) { [Windows.Forms.Application]::DoEvents() }
   if ($clock.Elapsed.TotalSeconds -ge 15) {
    try { $process.Kill(); [void]$process.WaitForExit(2000) } catch {}
    return [pscustomobject]@{ExitCode=-1;Lines=@()}
   }
  }
  $stdout=$out.GetAwaiter().GetResult()
  [void]$err.GetAwaiter().GetResult()
  return [pscustomobject]@{ExitCode=$process.ExitCode;Lines=@($stdout -split '\r?\n' | Where-Object { $_.Trim().Length -gt 0 })}
 } finally { $process.Dispose() }
}
# Only retry read-only checks. Never automatically repeat a database mutation.
function Request-ArsDockerRetry {
 if (-not (Get-Command Show-ArsSetupPage -ErrorAction SilentlyContinue)) { return $false }
 if ($script:progressForm) { Set-ArsTaskbar $script:progressForm $script:progressBar.Value 8 }
 try {
  return (Show-ArsSetupPage 'Docker connection interrupted' ('Setup is paused while Docker Desktop is unavailable.'+[Environment]::NewLine+[Environment]::NewLine+'Open Docker Desktop and wait for the engine to respond. If necessary, use Troubleshoot > Restart after ensuring other workloads can safely stop. Never purge data or reset to factory defaults.'+[Environment]::NewLine+[Environment]::NewLine+'Select Retry connection to continue checking, or Cancel to stop setup safely.') 'Retry connection')
 } finally {
  if ($script:progressForm) {
   Set-ArsTaskbar $script:progressForm $script:progressBar.Value 2
   $script:progressForm.Activate()
  }
 }
}
function Wait-ArsDockerReady {
 $plan=Get-ArsPrerequisitePlan
 while ($plan.Docker -eq 'installed') {
  if (-not (Request-ArsDockerRetry)) { throw 'Docker connection check cancelled. Existing files and databases retained.' }
  $plan=Get-ArsPrerequisitePlan
 }
 return $plan
}
function Get-ArsDockerInventory([string]$arguments) {
 do {
 for ($attempt=1;$attempt -le 3;$attempt++) {
  $probe=Invoke-ArsDockerProbe $arguments
  if ($probe.ExitCode -eq 0) { return $probe.Lines }
  if ($script:progressForm) {
   $script:elapsedText.Text="Checking Docker connection ($attempt of 3)"
   [Windows.Forms.Application]::DoEvents()
  }
  if ($attempt -lt 3) { for ($tick=0;$tick -lt 20;$tick++) { if ($script:progressForm) { [Windows.Forms.Application]::DoEvents() }; Start-Sleep -Milliseconds 100 } }
 }
 } while (Request-ArsDockerRetry)
 throw 'Docker Desktop is not responding. Setup stopped before making further changes. Restart Docker Desktop from Troubleshoot and retry. Do not purge data or reset to factory defaults.'
}
# Windows dependency bootstrap: install missing components only, never upgrade in place.
function Get-ArsPrerequisitePlan {
 $node=Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 $npm=Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 $docker=Get-Command docker -ErrorAction SilentlyContinue | Select-Object -First 1
 $nodeStatus='missing'
 if ($node) {
  $nodePath=$node.Path
  if ($script:arsNodeExecutable) { $nodePath=$script:arsNodeExecutable }
  $npmPath=Join-Path (Split-Path -Parent $nodePath) 'npm.cmd'
  $nodeStatus='incompatible'
  if ((Test-Path -LiteralPath $nodePath -PathType Leaf) -and (Test-Path -LiteralPath $npmPath -PathType Leaf)) {
   $version=& $nodePath -p 'process.versions.node'
   if ($LASTEXITCODE -eq 0 -and $version -match '^(22|24)\.(\d+)\.\d+$' -and ($Matches[1] -eq '24' -or [int]$Matches[2] -ge 12)) {
    $nodeStatus='ready'
    $script:arsNodeExecutable=$nodePath
    $script:arsNpmExecutable=$npmPath
    $nodeDirectory=Split-Path -Parent $nodePath
    if (($env:Path -split ';')[0] -ine $nodeDirectory) { $env:Path=$nodeDirectory+';'+$env:Path }
   }
  }
 } elseif ($npm) { $nodeStatus='incompatible' }
 $dockerStatus='missing'
 $dockerOverrides=@('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH') | Where-Object {
  $null -ne [Environment]::GetEnvironmentVariable($_,'Process')
 }
 if ($dockerOverrides) { $dockerStatus='unsupported' }
 if ($docker -and $dockerStatus -ne 'unsupported') {
  $dockerStatus='installed'
  $endpoint=Invoke-ArsDockerProbe 'context inspect --format "{{.Endpoints.docker.Host}}"'
  if ($endpoint.ExitCode -eq 0 -and ($endpoint.Lines.Count -ne 1 -or $endpoint.Lines[0] -cnotin @('npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'))) {
   $dockerStatus='unsupported'
  } elseif ($endpoint.ExitCode -eq 0) {
   $os=Invoke-ArsDockerProbe 'info --format "{{.OSType}}"'
   if ($os.ExitCode -eq 0) {
    $dockerStatus='unsupported'
    if ($os.Lines.Count -eq 1 -and $os.Lines[0] -ceq 'linux') {
     $compose=Invoke-ArsDockerProbe 'compose version'
     if ($compose.ExitCode -eq 0) {
      $volumes=Invoke-ArsDockerProbe 'volume ls --format "{{.Name}}"'
      $containers=Invoke-ArsDockerProbe 'ps -a --format "{{.Names}}"'
      if ($volumes.ExitCode -eq 0 -and $containers.ExitCode -eq 0) { $dockerStatus='ready' }
      else { $dockerStatus='installed' }
     }
    }
   }
  }
 }
 [pscustomobject]@{Node=$nodeStatus;Docker=$dockerStatus;WinGet=[bool](Get-Command winget -ErrorAction SilentlyContinue)}
}
. (Join-Path $PSScriptRoot 'windows-offline-node.ps1')
. (Join-Path $PSScriptRoot 'windows-offline-docker.ps1')
function Install-ArsMissingPrerequisites {
 $plan=Get-ArsPrerequisitePlan
 # Start the installed desktop only if it is not running. Never reset or restart an existing engine automatically.
 if ($plan.Docker -eq 'installed' -and $plan.Node -ne 'incompatible' -and -not (Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue)) {
  $desktop=Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path -LiteralPath $desktop -PathType Leaf) { Start-Process -FilePath $desktop }
 }
 # Retry read-only readiness probes.
 for ($attempt=2; $attempt -le 12 -and $plan.Docker -eq 'installed' -and $plan.Node -ne 'incompatible'; $attempt++) {
  if ($script:progressForm) {
   $script:progressText.Text='Waiting for Docker Desktop to respond'
   $script:elapsedText.Text=('Connection attempt {0} of 12' -f $attempt)
  }
  for ($tick=0; $tick -lt 20; $tick++) {
   [Windows.Forms.Application]::DoEvents()
   Start-Sleep -Milliseconds 100
  }
  $plan=Get-ArsPrerequisitePlan
 }
 if ($plan.Docker -eq 'installed' -and $plan.Node -ne 'incompatible') { $plan=Wait-ArsDockerReady }
 if ($plan.Node -eq 'incompatible') { throw 'Existing Node.js is incompatible or incomplete. Supported runtimes are Node.js 22.12+ within 22.x or Node.js 24.x with npm. Setup will not replace an existing runtime.' }
 if ($plan.Node -eq 'ready' -and $plan.Docker -eq 'ready') { return $true }
 if ($plan.Docker -eq 'unsupported') { throw 'Setup requires local Docker Desktop in Linux-container mode with Compose v2 and no Docker connection overrides.' }
 if ($plan.Docker -eq 'installed') { throw 'Docker Desktop did not respond after repeated checks. Open Docker Desktop, wait for Engine running, or restart Docker Desktop from Troubleshoot. Never select Clean/Purge data or Reset to factory defaults. Then reopen Setup.' }
 $offlineNode=$null
 if ($plan.Node -eq 'missing') { $offlineNode=Get-ArsOfflineNodeInstaller $root }
 $offlineDocker=$null
 if ($plan.Docker -eq 'missing') { $offlineDocker=Get-ArsOfflineDockerInstaller $root }
 if ($script:arsOfflineOnly -and (($plan.Node -eq 'missing' -and -not $offlineNode) -or ($plan.Docker -eq 'missing' -and -not $offlineDocker))) {throw 'Offline setup requires all missing prerequisites to be present as verified bundled installers. No online download attempted.'}
 if (-not $plan.WinGet -and (($plan.Node -eq 'missing' -and -not $offlineNode) -or ($plan.Docker -eq 'missing' -and -not $offlineDocker))) { throw 'Windows Package Manager is unavailable. Install Microsoft App Installer, then reopen Setup.' }
 $missing=@()
 if ($plan.Node -eq 'missing') { $missing+='Node.js 22' }
 if ($plan.Docker -eq 'missing') { $missing+='Docker Desktop' }
 $sourceDescription=if ($script:arsOfflineOnly) {'verified bundled installers only'} else {'verified bundled installers where available or Windows Package Manager'}
 $message='Setup can prepare the following missing prerequisites using '+$sourceDescription+': '+($missing -join ', ')+'. Publisher installers may request permission, license acceptance or restart. Continue?'
 if ([System.Windows.Forms.MessageBox]::Show($message,$title,'YesNo','Question') -ne 'Yes') { return $false }
 # Explicit source and exact IDs; no hash bypass or blanket license acceptance.
 if ($plan.Node -eq 'missing') {
  if ($offlineNode) {
   Invoke-ArsOfflineNodeInstall $root
  } else { Invoke-ArsSetupStage 'prerequisite-node' }
 }
 if ($plan.Docker -eq 'missing') {
  if ($offlineDocker) { Invoke-ArsOfflineDockerInstall $root }
  else { Invoke-ArsSetupStage 'prerequisite-docker' }
 }
 Offer-ArsSetupResume
 [void][System.Windows.Forms.MessageBox]::Show('Prerequisite installation steps completed. Restart Windows if requested, start Docker Desktop and finish its first-run prompts, then reopen ARS Setup. No ARS database has been created.',$title,'OK','Information')
 return $false
}
