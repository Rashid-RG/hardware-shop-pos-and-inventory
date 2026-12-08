# Stage a verified uploads ZIP in a NEW empty recovery directory.
# No overwrite, deletion, operational upload path, or activation.
param(
 [Parameter(Mandatory=$true)][string]$Archive,
 [Parameter(Mandatory=$true)][string]$ExpectedDigest,
 [Parameter(Mandatory=$true)][string]$Destination
)
$ErrorActionPreference='Stop'
if ($ExpectedDigest -cnotmatch '^[a-f0-9]{64}$') {throw 'Invalid archive digest.'}
. (Join-Path $PSScriptRoot 'windows-installed-lifecycle.ps1')
foreach ($p in @($Archive,$Destination)) {
 if (-not [IO.Path]::IsPathRooted($p)) {throw 'Absolute recovery path required.'}
 Assert-ArsAdapterPlainPath $p
}
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$parent=Split-Path -Parent $Destination
if ((Split-Path -Parent $parent) -ine (Join-Path $state 'cloud-recovery-rollback') -or (Split-Path -Leaf $parent) -cnotmatch '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' -or (Split-Path -Leaf $Destination) -cne 'candidate-uploads') {throw 'Managed candidate upload directory required.'}
if (@(Get-ChildItem -LiteralPath $Destination -Force).Count -ne 0) {throw 'Existing staging evidence must be retained.'}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream=[IO.File]::Open($Archive,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
 $sha=[Security.Cryptography.SHA256]::Create()
 try {
  if ([BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() -cne $ExpectedDigest) {throw 'Archive digest differs.'}
  $stream.Position=0
  $zip=New-Object System.IO.Compression.ZipArchive($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
  try {
   if ($zip.Entries.Count -gt 100000) {throw 'Archive inventory too large.'}
   $seen=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
   $plans=New-Object 'System.Collections.Generic.List[object]'
   [long]$total=0
   $base=[IO.Path]::GetFullPath($Destination).TrimEnd('\')
   foreach ($entry in $zip.Entries) {
    $name=$entry.FullName.Replace('\','/')
    $dir=$name.EndsWith('/')
    $parts=$name.TrimEnd('/').Split('/')
    $type=($entry.ExternalAttributes -shr 16) -band 61440
    if ($parts[0] -cne 'uploads' -or $parts.Count -gt 65 -or ($parts.Count -eq 1 -and -not $dir) -or $name.EndsWith('//') -or ($entry.ExternalAttributes -band 1024) -ne 0 -or $type -notin @(0,16384,32768) -or ($type -eq 16384 -and -not $dir) -or ($type -eq 32768 -and $dir)) {throw 'Unsafe archive member.'}
    foreach ($part in $parts) {
     if (-not $part -or $part -match '^\.{1,2}$|[\x00-\x1f<>:"|?*]|[. ]$|^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3]|conin\$|conout\$)(\.|$)') {throw 'Unsafe Windows archive path.'}
    }
    if (-not $seen.Add($name.TrimEnd('/')) -or $entry.Length -lt 0 -or ($dir -and $entry.Length -ne 0) -or $entry.Length -gt (68719476736-$total)) {throw 'Invalid archive inventory or size.'}
    $total+=$entry.Length
    $path=if ($parts.Count -eq 1) {$base} else {[IO.Path]::GetFullPath((Join-Path $base (($parts|Select-Object -Skip 1) -join '\')))}
    if ($path -ine $base -and -not $path.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase)) {throw 'Archive escapes staging directory.'}
    $plans.Add(@{entry=$entry;path=$path;directory=$dir})
   }
   foreach ($plan in $plans) {
    if ($plan.directory) {
     if ($plan.path -ine $base) {$null=[IO.Directory]::CreateDirectory($plan.path)}
     Assert-ArsAdapterPlainPath $plan.path
     continue
    }
    $folder=Split-Path -Parent $plan.path
    $null=[IO.Directory]::CreateDirectory($folder)
    Assert-ArsAdapterPlainPath $folder
    $out=[IO.File]::Open($plan.path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try {
     $inputStream=$plan.entry.Open()
     try {
      $buffer=New-Object byte[] 262144
      [long]$length=0
      while (($n=$inputStream.Read($buffer,0,$buffer.Length)) -gt 0) {
       $length+=$n
       if ($length -gt $plan.entry.Length) {throw 'Archive member exceeds declared length.'}
       $out.Write($buffer,0,$n)
      }
      if ($length -ne $plan.entry.Length) {throw 'Incomplete archive member.'}
      $out.Flush($true)
     } finally {$inputStream.Dispose()}
    } finally {$out.Dispose()}
   }
  } finally {$zip.Dispose()}
  $stream.Position=0
  if ([BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() -cne $ExpectedDigest) {throw 'Archive changed during staging.'}
 } finally {$sha.Dispose()}
} finally {$stream.Dispose()}
