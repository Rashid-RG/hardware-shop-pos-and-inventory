# Revalidate staged source against the independently trusted original signed ZIP.
param([Parameter(Mandatory=$true)][string]$Version,[switch]$PrepareBuild,[switch]$ApprovedManagedBuild)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'expand-windows-release.ps1')
. (Join-Path $PSScriptRoot 'windows-detached-signature.ps1')
. (Join-Path $PSScriptRoot 'windows-prepared-fingerprint.ps1')
if ($Version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$') { throw 'Invalid release version.' }
if ($ApprovedManagedBuild -and (-not $PrepareBuild -or $Version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$')) { throw 'Exact managed build approval required.' }
$state = Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$source = Join-Path (Join-Path $state 'staged-releases') $Version
$trust = Join-Path $state 'release-signing-public.pem'
if ($ApprovedManagedBuild) {
  foreach ($folder in @($state,(Split-Path -Parent $source),$source)) {
    $item=Get-Item -LiteralPath $folder -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid managed release directory.'}
  }
  $key=Get-Item -LiteralPath $trust -Force
  if ($key.PSIsContainer -or ($key.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $key.Length -gt 65536) {throw 'Invalid trusted key.'}
  $installed=(Get-Content -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'package.json') -Raw | ConvertFrom-Json).version
  if ([version]$Version -le [version]$installed) {throw 'Managed build requires a newer version.'}
}
$diagnostic='inputs'
$work = Join-Path ([IO.Path]::GetTempPath()) ('ars-reverify-' + [guid]::NewGuid().ToString('N'))
function Get-RegularTree([string]$Root) {
  $rootItem = Get-Item -LiteralPath $Root -Force
  if ($rootItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point in release tree.' }
  $queue = New-Object 'System.Collections.Generic.Queue[string]'
  $queue.Enqueue($Root)
  while ($queue.Count) {
    $folder = $queue.Dequeue()
    foreach ($item in Get-ChildItem -LiteralPath $folder -Force) {
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point in release tree.' }
      if ($item.PSIsContainer) { $queue.Enqueue($item.FullName) }
      else { $item }
    }
  }
}
try {
  $files = @(Get-RegularTree $source)
  New-Item -ItemType Directory -Path $work | Out-Null
  foreach ($name in @('.ars-release-manifest.json','.ars-release-manifest.sig','.ars-release.zip')) {
    $file = Join-Path $source $name
    $limit = switch ($name) { '.ars-release-manifest.json' {65536} '.ars-release-manifest.sig' {16384} default {536870912} }
    if ((Get-Item -LiteralPath $file).Length -gt $limit) { throw 'Oversized release evidence.' }
    Copy-Item -LiteralPath $file -Destination (Join-Path $work $name)
  }
  $manifest = Join-Path $work '.ars-release-manifest.json'
  $signature = Join-Path $work '.ars-release-manifest.sig'
  $archive = Join-Path $work '.ars-release.zip'
  $diagnostic='signature'
  Assert-ArsDetachedSignature $manifest $signature $trust
  $diagnostic='manifest'
  $data = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
  if ($data.product -cne 'ARS Distributor' -or $data.platform -cne 'windows' -or $data.version -cne $Version -or $data.sha256 -isnot [string] -or $data.sha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Release manifest mismatch.' }
  $diagnostic='checksum'
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ine $data.sha256) { throw 'Archive checksum mismatch.' }
  $diagnostic='extraction'
  $clean = Join-Path $work 'clean'
  Expand-ArsRelease $archive $clean
  $expected = @(Get-RegularTree $clean)
  $reserved = @('.ars-release-manifest.json','.ars-release-manifest.sig','.ars-release.zip')
  $actual = @($files | Where-Object { $_.FullName.Substring($source.Length+1) -notin $reserved })
  if ($actual.Count -ne $expected.Count) { throw 'Staged source file count mismatch.' }
  foreach ($item in $expected) {
    $relative = $item.FullName.Substring($clean.Length+1)
    if ($relative -in $reserved) { throw 'Reserved release evidence path.' }
    $candidate = Join-Path $source $relative
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf) -or (Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash) { throw "Staged source mismatch: $relative" }
  }
  Write-Host 'Staged source matches signed archive. Inspection only; no build or activation performed.'
  if ($PrepareBuild) {
    $package = Get-Content -LiteralPath (Join-Path $clean 'package.json') -Raw | ConvertFrom-Json
    if ($package.version -cne $Version) { throw 'Package version differs from signed release version.' }
    foreach ($required in @('package-lock.json','server.ts','scripts/start-local.ps1')) {
      if (-not (Test-Path -LiteralPath (Join-Path $clean $required) -PathType Leaf)) { throw 'Required release file missing.' }
    }
    # Reject an incomplete native update before starting dependency builds.
    foreach ($name in @('installer-runtime/maintenance-supervisor.exe','installer-runtime/desktop-host/ARS-Distributors.exe','installer-runtime/desktop-host/Microsoft.Web.WebView2.Core.dll','installer-runtime/desktop-host/Microsoft.Web.WebView2.WinForms.dll','installer-runtime/desktop-host/WebView2Loader.dll')) {
      $file=Join-Path $clean $name
      if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {throw 'Signed update does not contain the Windows native desktop and maintenance components.'}
      $item=Get-Item -LiteralPath $file -Force
      if ($item.Length -lt 2 -or $item.Length -gt 20MB) {throw 'Invalid signed Windows native component.'}
      $stream=[IO.File]::OpenRead($file)
      try {if ($stream.ReadByte() -ne 77 -or $stream.ReadByte() -ne 90) {throw 'Invalid signed Windows native component format.'}} finally {$stream.Dispose()}
    }
    $diagnostic='runtime'
    $node=Resolve-ArsPlainNodeExecutable
    $npm=Join-Path (Split-Path -Parent $node) 'npm.cmd'
    Assert-ArsPlainPath $npm
    if (-not (Test-Path -LiteralPath $npm -PathType Leaf)) {throw 'Matching npm executable required.'}
    $prepared = Join-Path $state 'prepared-releases'
    New-Item -ItemType Directory -Path $prepared -Force | Out-Null
    if ((Get-Item -LiteralPath $prepared -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Invalid prepared release directory.'}
    $target = Join-Path $prepared $Version
    if (Test-Path -LiteralPath $target) { $diagnostic='fingerprint'; throw 'Prepared release already exists; review retained build before retrying.' }
    if (-not $ApprovedManagedBuild) {
      $answer = Read-Host 'Type PREPARE to compile this signed release (does not activate it)'
      if ($answer -cne 'PREPARE') { return }
    }
    $pending = Join-Path $prepared ('.pending-' + [guid]::NewGuid().ToString('N'))
    try {
      Copy-Item -LiteralPath $clean -Destination $pending -Recurse
      # Explicit environment allowlist. This is process hygiene, not an OS sandbox.
      $buildHome = Join-Path $work 'build-home'
      New-Item -ItemType Directory -Path $buildHome | Out-Null
      # npm rejects the same path loaded as both user and global config.
      # Keep both empty and separate; never inherit the owner's npm credentials.
      $userConfig = Join-Path $buildHome 'user.npmrc'
      $globalConfig = Join-Path $buildHome 'global.npmrc'
      [IO.File]::WriteAllText($userConfig,'')
      [IO.File]::WriteAllText($globalConfig,'')
      $allowed = @('SystemRoot','WINDIR','ComSpec','PATHEXT','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','OS')
      $saved = @{}
      foreach ($entry in Get-ChildItem Env:) { $saved[$entry.Name] = $entry.Value }
      try {
        foreach ($key in @($saved.Keys)) { if ($key -notin $allowed) { [Environment]::SetEnvironmentVariable($key,$null,'Process') } }
        $env:Path = (Split-Path -Parent $node) + ';' + (Split-Path -Parent $npm) + ';' + (Join-Path $env:SystemRoot 'System32') + ';' + $env:SystemRoot
        $env:HOME = $buildHome
        $env:USERPROFILE = $buildHome
        $env:APPDATA = $buildHome
        $env:LOCALAPPDATA = $buildHome
        $env:TEMP = $buildHome
        $env:TMP = $buildHome
        $env:NPM_CONFIG_USERCONFIG = $userConfig
        $env:NPM_CONFIG_GLOBALCONFIG = $globalConfig
        $env:NPM_CONFIG_CACHE = Join-Path $buildHome 'npm-cache'
        Push-Location -LiteralPath $pending
        try {
          $diagnostic='dependencies'
          & $npm ci --include=dev --ignore-scripts --no-audit --no-fund
          if ($LASTEXITCODE -ne 0) { throw 'Release dependency preparation failed.' }
          $diagnostic='build'
          & $npm --ignore-scripts run build
          if ($LASTEXITCODE -ne 0) { throw 'Release build failed.' }
          # Compact only releases explicitly declaring the reviewed runtime
          # dependency split. A legacy signed source keeps its original tree.
          # Reinstall from the same lock after building, while still inside
          # the isolated build environment. Never prune an activated release.
          if ($package.arsWindowsPreparedRuntime -ceq 'production-v1') {
            $diagnostic='runtime-dependencies'
            & $npm ci --omit=dev --ignore-scripts --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw 'Production runtime dependency preparation failed.' }
          }
          & $node --check dist/server.cjs
          if ($LASTEXITCODE -ne 0) { throw 'Prepared server syntax check failed.' }
        } finally { Pop-Location }
      } finally {
        foreach ($entry in Get-ChildItem Env:) { [Environment]::SetEnvironmentVariable($entry.Name,$null,'Process') }
        foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key,$saved[$key],'Process') }
      }
      $diagnostic='fingerprint'
      foreach ($required in @('dist/server.cjs','dist/index.html')) {
        if (-not (Test-Path -LiteralPath (Join-Path $pending $required) -PathType Leaf)) { throw 'Production output missing.' }
      }
      Copy-Item -LiteralPath $manifest -Destination (Join-Path $pending '.ars-release-manifest.json')
      Copy-Item -LiteralPath $signature -Destination (Join-Path $pending '.ars-release-manifest.sig')
      Copy-Item -LiteralPath $archive -Destination (Join-Path $pending '.ars-release.zip')
      $fingerprintPath = Join-Path $pending '.ars-prepared-fingerprint.json'
      if (Test-Path -LiteralPath $fingerprintPath) { throw 'Reserved fingerprint path already exists.' }
      Get-ArsPreparedFingerprint $pending | ConvertTo-Json -Compress | Set-Content -LiteralPath $fingerprintPath -Encoding UTF8
      $null = Assert-ArsPreparedFingerprint $pending
      [IO.Directory]::Move($pending,$target)
      Write-Host "Prepared release: $target. Not activated. No database startup requested."
      if ($ApprovedManagedBuild) {Write-Output 'ARS_BUILD_PREPARED'}
    } finally {
      if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending -Recurse -Force }
    }
  }
} catch {
  if ($ApprovedManagedBuild) {[Console]::Error.WriteLine('ARS_PREPARATION_FAILURE='+$diagnostic)}
  throw
} finally {
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}

