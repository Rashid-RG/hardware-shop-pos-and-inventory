# Run ONLY from independently authenticated, administrator-protected support
# media, using an independently approved Node executable digest. Staging
# does not select or run the toolkit, start/stop POS, or change registration.
param(
 [Parameter(Mandatory=$true)][string]$Package,
 [Parameter(Mandatory=$true)][string]$Version,
 [Parameter(Mandatory=$true)][string]$Commit,
 [Parameter(Mandatory=$true)][string]$SourceArchiveDigest,
 [Parameter(Mandatory=$true)][string]$NodeSha256,
 [Parameter(Mandatory=$true)][string]$Confirmation
)
$ErrorActionPreference='Stop'
if ($Confirmation -cne 'STAGE VERIFIED TOOLKIT ONLY' -or $Version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$' -or $Commit -cnotmatch '^[a-f0-9]{40}$' -or $SourceArchiveDigest -cnotmatch '^[a-f0-9]{64}$' -or $NodeSha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Explicit approved toolkit staging identity required.'}
$principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {throw 'Elevated trusted staging required.'}
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
. (Join-Path $PSScriptRoot 'windows-toolkit-protected-store.ps1')
$base=Get-ArsProtectedToolkitBase
$target=Join-Path $base $Version
$evidence=Join-Path $base ($Version+'-evidence')
$Package=[IO.Path]::GetFullPath($Package)
Assert-ArsPlainPath $Package
$source=Join-Path $Package 'toolkit'
$manifest=Join-Path $Package 'toolkit-inventory.json'
$signature=Join-Path $Package 'toolkit-inventory.sig'
foreach ($p in @($source,$manifest,$signature)) {Assert-ArsPlainPath $p}
$node=Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'nodejs\node.exe'
$entry=Join-Path $PSScriptRoot 'stage-windows-toolkit-copy.mjs'
foreach ($p in @($node,$entry)) {Assert-ArsPlainPath $p}
if ((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ine $NodeSha256) {throw 'Approved Node executable differs.'}
$admin=New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')
$system=New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
$users=New-Object Security.Principal.SecurityIdentifier('S-1-5-32-545')
function New-RestrictedDirectory([string]$Path,[switch]$Readable) {
 if (Test-Path -LiteralPath $Path) {throw 'Toolkit staging destination already exists.'}
 $acl=New-Object Security.AccessControl.DirectorySecurity
 $acl.SetOwner($admin)
 $acl.SetAccessRuleProtection($true,$false)
 foreach ($sid in @($admin,$system)) {$acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))}
 if ($Readable) {$acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($users,'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow')))}
 [void][IO.Directory]::CreateDirectory($Path,$acl)
 Assert-ArsPlainPath $Path
 Assert-ArsProtectedToolkitDescriptor (Get-Acl -LiteralPath $Path) -Root
}
function Copy-Evidence([string]$From,[string]$To,[long]$Limit) {
 $input=[IO.File]::Open($From,'Open','Read','Read')
 try {
  if ($input.Length -lt 1 -or $input.Length -gt $Limit) {throw 'Invalid toolkit evidence size.'}
  $output=[IO.File]::Open($To,'CreateNew','Write','None')
  try {$input.CopyTo($output);$output.Flush($true)} finally {$output.Dispose()}
 } finally {$input.Dispose()}
}
function Set-PrivilegedOwnerTree([string]$Root) {
 $queue=New-Object 'System.Collections.Generic.Queue[string]'
 $queue.Enqueue($Root)
 $count=0
 while ($queue.Count) {
  $path=$queue.Dequeue();Assert-ArsPlainPath $path
  if (++$count -gt 200001) {throw 'Excessive toolkit staging inventory.'}
  $item=Get-Item -LiteralPath $path -Force
  $acl=Get-Acl -LiteralPath $path
  $acl.SetOwner($admin)
  Set-Acl -LiteralPath $path -AclObject $acl
  Assert-ArsProtectedToolkitDescriptor (Get-Acl -LiteralPath $path)
  if ($item.PSIsContainer) {foreach ($child in Get-ChildItem -LiteralPath $path -Force) {$queue.Enqueue($child.FullName)}}
 }
}
$mutex=New-Object Threading.Mutex($false,'Global\ARSProtectedToolkitStaging')
$owned=$false
$saved=@{}
try {
 try {$owned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owned=$true;throw 'Interrupted toolkit staging requires review.'}
 if (-not $owned) {throw 'Toolkit staging already active.'}
 # Check existing parent before creating anything in privileged storage.
 $cursor=Split-Path -Parent $base
 while ($cursor) {
  Assert-ArsPlainPath $cursor
  Assert-ArsProtectedToolkitDescriptor (Get-Acl -LiteralPath $cursor) -Ancestor
  $cursor=Split-Path -Parent $cursor
 }
 if (-not (Test-Path -LiteralPath $base)) {New-RestrictedDirectory $base -Readable}
 Assert-ArsPlainPath $base
 Assert-ArsProtectedToolkitDescriptor (Get-Acl -LiteralPath $base) -Root
 if ((Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $evidence)) {throw 'Existing toolkit or incomplete staging retained. No overwrite permitted.'}
 New-RestrictedDirectory $target
 New-RestrictedDirectory $evidence
 $savedManifest=Join-Path $evidence 'toolkit-inventory.json'
 $savedSignature=Join-Path $evidence 'toolkit-inventory.sig'
 Copy-Evidence $manifest $savedManifest 64MB
 Copy-Evidence $signature $savedSignature 16KB
 foreach ($name in @('NODE_OPTIONS','NODE_PATH')) {
  $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
  [Environment]::SetEnvironmentVariable($name,$null,'Process')
 }
 $first=@(& $node $entry copy $source $target $savedManifest $savedSignature $Version $Commit $SourceArchiveDigest)
 if ($LASTEXITCODE -ne 0) {throw 'Signed toolkit copying failed. Incomplete staging retained.'}
 $proof=($first -join [Environment]::NewLine)|ConvertFrom-Json
 if ($proof.signatureVerified -ne $true -or $proof.completeInventoryMatched -ne $true -or $proof.activationAllowed -ne $false) {throw 'Invalid signed toolkit copy evidence.'}
 # Restrict every child owner before exposing ordinary read/execute access.
 Set-PrivilegedOwnerTree $target
 Set-PrivilegedOwnerTree $evidence
 foreach ($p in @($target,$evidence)) {
  $acl=Get-Acl -LiteralPath $p
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($users,'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow')))
  Set-Acl -LiteralPath $p -AclObject $acl
 }
 $review=Join-Path $PSScriptRoot 'review-windows-toolkit-filesystem.ps1'
 $before=(& $review -Root $target -ProtectedStore)|ConvertFrom-Json
 if ((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ine $NodeSha256) {throw 'Approved Node executable changed.'}
 $second=@(& $node $entry verify $source $target $savedManifest $savedSignature $Version $Commit $SourceArchiveDigest)
 if ($LASTEXITCODE -ne 0) {throw 'Protected toolkit final signature review failed.'}
 $final=($second -join [Environment]::NewLine)|ConvertFrom-Json
 $after=(& $review -Root $target -ProtectedStore)|ConvertFrom-Json
 if ($final.inventoryDigest -cne $proof.inventoryDigest -or $final.signatureVerified -ne $true -or $final.completeInventoryMatched -ne $true -or $final.activationAllowed -ne $false -or $before.kind -cne 'windows-protected-toolkit-filesystem-observation' -or $after.kind -cne $before.kind -or $before.protectedStoreObserved -ne $true -or $after.protectedStoreObserved -ne $true -or $before.metadataDigest -cne $after.metadataDigest -or $before.ancestorDigest -cne $after.ancestorDigest) {throw 'Final protected toolkit observation differs.'}
 $record=[ordered]@{schema=1;kind='windows-protected-toolkit-staging-observation';version=$Version;commit=$Commit;sourceArchiveDigest=$SourceArchiveDigest;inventoryDigest=$final.inventoryDigest;trustDigest=$final.trustDigest;metadataDigest=$after.metadataDigest;ancestorDigest=$after.ancestorDigest;entryCount=$after.entryCount;nodeSha256=$NodeSha256;staged=$true;executionAllowed=$false;migrationAllowed=$false;activationAllowed=$false;startupAllowed=$false}
 $receipt=Join-Path $evidence 'staging-observation.json'
 $stream=[IO.File]::Open($receipt,'CreateNew','Write','None')
 try {$bytes=[Text.Encoding]::UTF8.GetBytes(($record|ConvertTo-Json -Compress));$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)} finally {$stream.Dispose()}
 $acl=Get-Acl -LiteralPath $receipt;$acl.SetOwner($admin);Set-Acl -LiteralPath $receipt -AclObject $acl
 Assert-ArsProtectedToolkitDescriptor (Get-Acl -LiteralPath $receipt)
 $record|ConvertTo-Json -Compress
} finally {
 foreach ($name in $saved.Keys) {[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
 if ($owned) {$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
