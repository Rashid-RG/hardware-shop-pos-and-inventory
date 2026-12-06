# Support-only preflight. Run from independently authenticated protected
# support media, never from the candidate itself. Does not install an update.
param(
 [Parameter(Mandatory=$true)][string]$ToolkitVersion,
 [Parameter(Mandatory=$true)][string]$Commit,
 [Parameter(Mandatory=$true)][string]$SourceArchiveDigest,
 [Parameter(Mandatory=$true)][string]$NodeSha256,
 [Parameter(Mandatory=$true)][string]$CandidateVersion
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-toolkit-protected-store.ps1')
. (Join-Path $PSScriptRoot 'windows-fresh-permanent-runtime.ps1')
. (Join-Path $PSScriptRoot 'windows-installation-identity.ps1')
Assert-ArsNonElevatedToolkitCaller
if ($CandidateVersion -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {throw 'Exact stable candidate version required.'}
$review=(& (Join-Path $PSScriptRoot 'review-windows-protected-toolkit.ps1') -Version $ToolkitVersion -Commit $Commit -SourceArchiveDigest $SourceArchiveDigest -NodeSha256 $NodeSha256)|ConvertFrom-Json
if ($review.kind -cne 'windows-protected-toolkit-revalidated' -or $review.version -cne $ToolkitVersion -or $review.commit -cne $Commit -or $review.sourceArchiveDigest -cne $SourceArchiveDigest -or $review.stagingEvidenceMatched -ne $true -or $review.signatureVerified -ne $true -or $review.protectedStoreObserved -ne $true -or $review.executionAllowed -ne $false -or $review.activationAllowed -ne $false) {throw 'Protected toolkit diagnostic identity differs.'}
$state=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RS Nextward\ARS Distributor'
$registration=Join-Path $state 'runtime-registration.json'
Assert-ArsPlainPath $registration
$item=Get-Item -LiteralPath $registration -Force
if ($item.PSIsContainer -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid original registration.'}
$before=(Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash
$r=Get-Content -LiteralPath $registration -Raw|ConvertFrom-Json
if ($r.project -isnot [string] -or $r.project -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($r.project) -ine $r.project) {throw 'Invalid original installation path.'}
$original=$r.project
$null=Get-ArsRegisteredPermanentRuntime $original $state
$null=Review-ArsInstallationIdentity $original $state
if ((Get-FileHash -LiteralPath $registration -Algorithm SHA256).Hash -cne $before) {throw 'Original registration changed.'}
$root=Join-Path (Get-ArsProtectedToolkitBase) $ToolkitVersion
$null=Get-ArsProtectedToolkitAncestorObservation $root
$entry=Join-Path $root 'scripts\windows-original-anchored-preflight.mjs'
$node=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'nodejs\node.exe'
foreach ($p in @($entry,$node)) {Assert-ArsPlainPath $p}
if ((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ine $NodeSha256) {throw 'Approved Node executable differs.'}
$saved=@{}
try {
 foreach ($name in @('NODE_OPTIONS','NODE_PATH','ARS_RUNTIME_ROOT')) {
  $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
  [Environment]::SetEnvironmentVariable($name,$null,'Process')
 }
 # The diagnostic explicitly uses the original native worker. Never change
 # the active toolkit pointer, original files, or normal update permissions.
 & $node $entry $CandidateVersion
 if ($LASTEXITCODE -ne 0) {throw 'Read-only preflight blocked. Retain diagnostic evidence.'}
} finally {
 foreach ($name in $saved.Keys) {[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
}
