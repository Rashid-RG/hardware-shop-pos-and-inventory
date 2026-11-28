# Windows dependency bootstrap: install missing components only, never upgrade in place.
function Get-ArsPrerequisitePlan {
 $node=Get-Command node -ErrorAction SilentlyContinue
 $npm=Get-Command npm.cmd -ErrorAction SilentlyContinue
 $docker=Get-Command docker -ErrorAction SilentlyContinue
 $nodeStatus='missing'
 if ($node) {
  $version=& node -p 'process.versions.node'
  if ($LASTEXITCODE -ne 0) { $nodeStatus='incompatible' }
  elseif ($version -match '^(22|24)\.(\d+)\.\d+$' -and ($Matches[1] -eq '24' -or [int]$Matches[2] -ge 12) -and $npm) { $nodeStatus='ready' }
  else { $nodeStatus='incompatible' }
 } elseif ($npm) { $nodeStatus='incompatible' }
 $dockerStatus='missing'
 $dockerOverrides=@('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH') | Where-Object {
  $null -ne [Environment]::GetEnvironmentVariable($_,'Process')
 }
 if ($dockerOverrides) { $dockerStatus='unsupported' }
 if ($docker -and $dockerStatus -ne 'unsupported') {
  $dockerStatus='installed'
  $endpoint=@(& docker context inspect --format '{{.Endpoints.docker.Host}}' 2>$null)
  if ($LASTEXITCODE -eq 0 -and ($endpoint.Count -ne 1 -or $endpoint[0] -cnotin @('npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine'))) {
   $dockerStatus='unsupported'
  } elseif ($LASTEXITCODE -eq 0) {
   $os=@(& docker info --format '{{.OSType}}' 2>$null)
   if ($LASTEXITCODE -eq 0) {
    $dockerStatus='unsupported'
    if ($os.Count -eq 1 -and $os[0] -ceq 'linux') {
     & docker compose version 2>$null | Out-Null
     if ($LASTEXITCODE -eq 0) { $dockerStatus='ready' }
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
 # Retry read-only readiness probes, never restart or reset Docker automatically.
 for ($attempt=2; $attempt -le 4 -and $plan.Docker -eq 'installed' -and $plan.Node -ne 'incompatible'; $attempt++) {
  if ($script:progressForm) {
   $script:progressText.Text='Waiting for Docker Desktop to respond'
   $script:elapsedText.Text=('Connection attempt {0} of 4' -f $attempt)
  }
  for ($tick=0; $tick -lt 20; $tick++) {
   [Windows.Forms.Application]::DoEvents()
   Start-Sleep -Milliseconds 100
  }
  $plan=Get-ArsPrerequisitePlan
 }
 if ($plan.Node -eq 'incompatible') { throw 'Existing Node.js is incompatible or incomplete. Supported runtimes are Node.js 22.12+ within 22.x or Node.js 24.x with npm. Setup will not replace an existing runtime.' }
 if ($plan.Node -eq 'ready' -and $plan.Docker -eq 'ready') { return $true }
 if ($plan.Docker -eq 'unsupported') { throw 'Setup requires local Docker Desktop in Linux-container mode with Compose v2 and no Docker connection overrides.' }
 if ($plan.Docker -eq 'installed') { throw 'Docker Desktop did not respond after four checks. Open Docker Desktop, wait for Engine running, or restart Docker Desktop from Troubleshoot. Never select Clean/Purge data or Reset to factory defaults. Then reopen Setup.' }
 $offlineNode=$null
 if ($plan.Node -eq 'missing') { $offlineNode=Get-ArsOfflineNodeInstaller $root }
 $offlineDocker=$null
 if ($plan.Docker -eq 'missing') { $offlineDocker=Get-ArsOfflineDockerInstaller $root }
 if (-not $plan.WinGet -and (($plan.Node -eq 'missing' -and -not $offlineNode) -or ($plan.Docker -eq 'missing' -and -not $offlineDocker))) { throw 'Windows Package Manager is unavailable. Install Microsoft App Installer, then reopen Setup.' }
 $missing=@()
 if ($plan.Node -eq 'missing') { $missing+='Node.js 22' }
 if ($plan.Docker -eq 'missing') { $missing+='Docker Desktop' }
 $message='Setup can prepare the following missing prerequisites using verified bundled installers where available or Windows Package Manager: '+($missing -join ', ')+'. Publisher installers may request permission, license acceptance or restart. Continue?'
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
