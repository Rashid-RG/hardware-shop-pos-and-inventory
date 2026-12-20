# External runtime is explicit and must already exist. Legacy paths remain the default.
function Get-ArsWindowsRuntimeRoot([string]$ProjectRoot) {
  $project=[IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\')
  $override=[Environment]::GetEnvironmentVariable('ARS_RUNTIME_ROOT','Process')
  if ($null -eq $override) { return $project }
  if ([string]::IsNullOrWhiteSpace($override) -or $override -notmatch '^[A-Za-z]:[\\/]') { throw 'ARS_RUNTIME_ROOT must be an absolute local Windows directory.' }
  $runtime=[IO.Path]::GetFullPath($override).TrimEnd('\')
  if ($runtime -ieq $project -or $runtime.StartsWith($project+'\',[StringComparison]::OrdinalIgnoreCase) -or $project.StartsWith($runtime+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'External runtime must be outside the application release and must not contain it.' }
  $cursor=$runtime
  while ($cursor) {
    $item=Get-Item -LiteralPath $cursor -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid external runtime directory or ancestor.' }
    $cursor=Split-Path -Parent $cursor
  }
  foreach ($name in @('.env.local','uploads','backups')) {
    $item=Get-Item -LiteralPath (Join-Path $runtime $name) -Force
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($item.PSIsContainer -ne ($name -ne '.env.local'))) { throw 'Invalid external runtime member.' }
  }
  return $runtime
}


# Backup jobs execute independently of the desktop process and do not inherit
# its runtime environment. Resolve the registered original installation even
# when launched by Task Scheduler. Never silently fall back after publication.
function Get-ArsWindowsBackupRuntimeRoot([string]$ProjectRoot,[switch]$ProtectedMaintenance) {
  $project=[IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\')
  $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
  $control=Join-Path $state 'desktop-control'
  $registration=Join-Path $state 'runtime-registration.json'
  $permanent=Join-Path $state 'runtime'
  $explicit=[Environment]::GetEnvironmentVariable('ARS_RUNTIME_ROOT','Process')
  if (Test-Path -LiteralPath $control) {
    $blocked=@(Get-ChildItem -LiteralPath $control -Force | Where-Object {$_.Name -in @('runtime-migration-interrupted.json','runtime-activation-interrupted.json','repair-interrupted.json','handoff-pending.json','installed-update-pending.json','cloud-recovery-pending.json')})
    if ($blocked.Count -and -not $ProtectedMaintenance) {throw 'Backup blocked by retained update or migration evidence.'}
    if ($ProtectedMaintenance -and @($blocked | Where-Object {$_.Name -ne 'installed-update-pending.json'}).Count) {throw 'Unrelated migration or recovery incident blocks protected backup.'}
  }
  if (Test-Path -LiteralPath $registration) {
    # The receipt is permanently tied to the original installation, not
    # whichever application version is currently selected.
    $item=Get-Item -LiteralPath $registration -Force
    if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid runtime registration.'}
    $record=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
    if ($record.project -isnot [string] -or -not [IO.Path]::IsPathRooted($record.project)) {throw 'Invalid registered original project.'}
    . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
    $verified=Get-ArsRegisteredPermanentRuntime $record.project $state
    if ($explicit -and [IO.Path]::GetFullPath($explicit).TrimEnd('\') -ine $verified) {throw 'Explicit backup runtime differs from registered storage.'}
    if ($project -ine $record.project) {
      # Only a managed selected release may use the original registration.
      $pointer=Join-Path $control 'installed-selected-release.json'
      $receipt=Join-Path $control 'installed-operational-release.json'
      foreach ($p in @($pointer,$receipt)) {
        Assert-ArsPlainPath $p
        $s=Get-Item -LiteralPath $p -Force
        if ($s.PSIsContainer -or $s.Length -lt 1 -or $s.Length -gt 65536) {throw 'Invalid backup release evidence.'}
      }
      $selected=Get-Content -LiteralPath $pointer -Raw|ConvertFrom-Json
      $ready=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
      if ($selected.kind -cne 'installed-release-pointer' -or $selected.activationAllowed -ne $false -or $selected.project -ine $project -or $ready.kind -cne 'installed-cold-restart-authorization' -or $ready.activationAllowed -ne $false -or $ready.runtime -ine $verified -or $ready.release.project -ine $project -or $ready.release.digest -cne $selected.digest -or $ready.release.serverDigest -cne $selected.serverDigest -or (Get-FileHash -LiteralPath (Join-Path $project 'dist/server.cjs') -Algorithm SHA256).Hash -ine $selected.serverDigest) {throw 'Backup release selection differs.'}
    }
    return $verified
  }
  if ((Test-Path -LiteralPath $permanent) -or ((Test-Path -LiteralPath $state) -and @(Get-ChildItem -LiteralPath $state -Force | Where-Object {$_.Name -like '.fresh-runtime-*' -or $_.Name -like '.migration-runtime-*'}).Count)) {throw 'Incomplete permanent runtime registration; backup cannot use stale storage.'}
  # Legacy protected preflight can still explicitly inspect a prepared
  # runtime. It cannot implicitly select it for scheduled backup.
  return (Get-ArsWindowsRuntimeRoot $project)
}

# A managed update changes the running project, never the original registration.
function Get-ArsIncidentRuntime([string]$ToolRoot,[string]$InstanceRoot,[string]$StateRoot) {
  $reg=Join-Path $StateRoot 'runtime-registration.json'
  Assert-ArsPlainPath $reg
  $registration=Get-Content -Raw -LiteralPath $reg | ConvertFrom-Json
  if ($registration.project -isnot [string] -or $ToolRoot -inotmatch '^[A-Za-z]:[\\/]' -or $InstanceRoot -inotmatch '^[A-Za-z]:[\\/]') {throw 'Invalid incident project.'}
  if ($ToolRoot -ine $registration.project -and $ToolRoot -ine $InstanceRoot) {throw 'Unrelated incident verifier.'}
  Assert-ArsPlainPath $InstanceRoot
  $permanent=Get-ArsRegisteredPermanentRuntime $registration.project $StateRoot
  $controlRoot=Join-Path $StateRoot 'desktop-control'
  $selected=Test-Path -LiteralPath (Join-Path $controlRoot 'installed-selected-release.json')
  $ready=Test-Path -LiteralPath (Join-Path $controlRoot 'installed-operational-release.json')
  if ($selected -ne $ready -or ($selected -and $InstanceRoot -ieq $registration.project)) {throw 'Inconsistent incident selection.'}
  $resolved=Get-ArsWindowsBackupRuntimeRoot $InstanceRoot
  if ($resolved -ine $permanent) {throw 'Incident runtime differs.'}
  return $resolved
}
