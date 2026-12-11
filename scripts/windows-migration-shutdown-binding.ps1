# Only a managed signed migration toolkit may target the original session.
# The native host independently authenticates both releases before calling.
# No caller-supplied runtime, pipe, secret, PID, or maintenance record.
function Get-ArsMigrationShutdownOriginal([string]$Toolkit,[string]$Original) {
  . (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
  . (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
  . (Join-Path $PSScriptRoot 'windows-installed-release-review.ps1')
  $state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
  $control=Join-Path $state 'desktop-control'
  $version=Split-Path -Leaf $Toolkit
  if ($Original -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($Original) -ine $Original -or $version -cnotmatch '^1\.0\.(1[5-9]|[2-9][0-9]|[1-9][0-9]{2,8})$' -or $Toolkit -ine (Join-Path (Join-Path $state 'prepared-releases') $version)) {throw 'Exact managed migration paths required.'}
  $null=Get-ArsRegisteredPermanentRuntime $Original $state
  function Read-ShutdownBinding([string]$path) {
    Assert-ArsPlainPath $path
    $item=Get-Item -LiteralPath $path -Force
    if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid shutdown transaction evidence.'}
    Get-Content -LiteralPath $path -Raw|ConvertFrom-Json
  }
  $holdPath=Join-Path $control 'installed-update-pending.json'
  $hold=Read-ShutdownBinding $holdPath
  if ($hold.schema -ne 1 -or $hold.kind -cne 'installed-update-pending' -or $hold.id -cnotmatch '^[a-f0-9]{32}$' -or $hold.activationAllowed -isnot [bool] -or $hold.activationAllowed) {throw 'Bound update hold required.'}
  $savedPath=Join-Path (Join-Path (Join-Path $state 'installed-update-recovery') $hold.id) 'orchestration.json'
  $saved=Read-ShutdownBinding $savedPath
  if ($saved.schema -ne 1 -or $saved.id -cne $hold.id -or $saved.activationAllowed -isnot [bool] -or $saved.activationAllowed -or $saved.previous.project -ine $Original -or $saved.previous.version -cne '1.0.12' -or $saved.candidate.project -ine $Toolkit -or $saved.candidate.version -cne $version -or $saved.previous.digest -cne $hold.previous -or $saved.candidate.digest -cne $hold.candidate -or $saved.migrationBinding.kind -cne 'windows-coordinator-migration-transaction') {throw 'Exact migration shutdown transaction required.'}
  $previous=Get-ArsInstalledReleaseReview $Original '1.0.12' 'previous' $state
  $candidate=Get-ArsInstalledReleaseReview $Toolkit $version 'candidate' $state
  foreach ($key in @('digest','serverDigest')) {
    if ($previous.$key -cne $saved.previous.$key -or $candidate.$key -cne $saved.candidate.$key) {throw 'Shutdown release identity differs.'}
  }
  if ((Read-ShutdownBinding $holdPath|ConvertTo-Json -Depth 10 -Compress) -cne ($hold|ConvertTo-Json -Depth 10 -Compress) -or (Read-ShutdownBinding $savedPath|ConvertTo-Json -Depth 10 -Compress) -cne ($saved|ConvertTo-Json -Depth 10 -Compress)) {throw 'Shutdown binding changed.'}
  return $Original
}
