# Trusted read-only support entrypoint. Revalidate the staged version
# using independent approved release and Node identities. Never run it.
param(
 [Parameter(Mandatory=$true)][string]$Version,
 [Parameter(Mandatory=$true)][string]$Commit,
 [Parameter(Mandatory=$true)][string]$SourceArchiveDigest,
 [Parameter(Mandatory=$true)][string]$NodeSha256
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
. (Join-Path $PSScriptRoot 'windows-toolkit-protected-store.ps1')
Assert-ArsNonElevatedToolkitCaller
if ($Commit -cnotmatch '^[a-f0-9]{40}$' -or $SourceArchiveDigest -cnotmatch '^[a-f0-9]{64}$' -or $NodeSha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Exact independently approved toolkit identity required.'}
$proof=Get-ArsProtectedToolkitEvidence $Version
$node=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'nodejs\node.exe'
Assert-ArsPlainPath $node
if ((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ine $NodeSha256) {throw 'Approved Node executable differs.'}
$review=Join-Path $PSScriptRoot 'review-windows-toolkit-filesystem.ps1'
$entry=Join-Path $PSScriptRoot 'stage-windows-toolkit-copy.mjs'
$bind=Join-Path $PSScriptRoot 'review-windows-toolkit-staging-binding.mjs'
foreach ($p in @($review,$entry,$bind)) {Assert-ArsPlainPath $p}
# Evidence is transferred by stdin, not a candidate-controlled script or
# writable temporary executable. Only fixed approved Node modules run.
$saved=@{}
try {
 foreach ($name in @('NODE_OPTIONS','NODE_PATH')) {
  $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
  [Environment]::SetEnvironmentVariable($name,$null,'Process')
 }
 $first=(& $review -Root $proof.root -ProtectedStore)|ConvertFrom-Json
 $signed=@(& $node $entry verify $proof.root $proof.root (Join-Path $proof.folder 'toolkit-inventory.json') (Join-Path $proof.folder 'toolkit-inventory.sig') $Version $Commit $SourceArchiveDigest)
 if ($LASTEXITCODE -ne 0) {throw 'Protected toolkit signature verification failed.'}
 $last=(& $review -Root $proof.root -ProtectedStore)|ConvertFrom-Json
 $after=Get-ArsProtectedToolkitEvidence $Version
 if ($after.digests -cne $proof.digests -or (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ine $NodeSha256) {throw 'Protected toolkit evidence changed during review.'}
 $inputRecord=[ordered]@{receipt=(Get-Content -LiteralPath (Join-Path $proof.folder 'staging-observation.json') -Raw|ConvertFrom-Json);signed=(($signed -join [Environment]::NewLine)|ConvertFrom-Json);first=$first;last=$last;approved=[ordered]@{version=$Version;commit=$Commit;sourceArchiveDigest=$SourceArchiveDigest;nodeSha256=$NodeSha256;root=$proof.root}}
 $result=@(($inputRecord|ConvertTo-Json -Depth 8 -Compress) | & $node $bind)
 if ($LASTEXITCODE -ne 0) {throw 'Protected toolkit staging evidence mismatch.'}
 $result -join [Environment]::NewLine
} finally {
 foreach ($name in $saved.Keys) {[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
}
