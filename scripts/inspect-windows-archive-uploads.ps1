# Read-only ZIP entry hashing. No extraction, no filesystem writes.
param([Parameter(Mandatory=$true)][string]$Archive,[Parameter(Mandatory=$true)][string]$ExpectedDigest)
$ErrorActionPreference='Stop'
try {
 [Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
 if ($ExpectedDigest -cnotmatch '^[a-f0-9]{64}$' -or -not [IO.Path]::IsPathRooted($Archive)) {throw 'Invalid archive binding.'}
 Add-Type -AssemblyName System.IO.Compression
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $stream=[IO.File]::Open($Archive,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
 try {
  $sha=[Security.Cryptography.SHA256]::Create()
  try {
   $actual=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()
   if ($actual -cne $ExpectedDigest) {throw 'Archive digest differs.'}
   $stream.Position=0
   $zip=New-Object System.IO.Compression.ZipArchive($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
   try {
    if ($zip.Entries.Count -gt 100000) {throw 'Archive inventory too large.'}
    $entries=New-Object 'System.Collections.Generic.List[object]'
    [long]$total=0
    foreach ($entry in $zip.Entries) {
     $type=($entry.ExternalAttributes -shr 16) -band 61440
     $directory=$entry.FullName.EndsWith('/') -or $entry.FullName.EndsWith('\')
     if (($entry.ExternalAttributes -band 1024) -ne 0 -or $type -notin @(0,16384,32768) -or ($type -eq 16384 -and -not $directory) -or ($type -eq 32768 -and $directory)) {throw 'Unsupported archive entry type.'}
     if ($entry.FullName.Length -gt 32767 -or $entry.Length -lt 0 -or $entry.Length -gt 68719476736 -or $total -gt (68719476736-$entry.Length)) {throw 'Archive size limit exceeded.'}
     $total+=$entry.Length
     if ($directory -and $entry.Length -ne 0) {throw 'Invalid directory entry.'}
     $inputStream=$entry.Open()
     try {
      $buffer=New-Object byte[] 262144
      [long]$length=0
      $entryHash=[Security.Cryptography.SHA256]::Create()
      try {
       while (($n=$inputStream.Read($buffer,0,$buffer.Length)) -gt 0) {
        $length+=$n
        if ($length -gt $entry.Length) {throw 'Archive entry exceeds declared length.'}
        $null=$entryHash.TransformBlock($buffer,0,$n,$buffer,0)
       }
       $null=$entryHash.TransformFinalBlock([byte[]]@(),0,0)
       if ($length -ne $entry.Length) {throw 'Archive entry length differs.'}
       $digest=[BitConverter]::ToString($entryHash.Hash).Replace('-','').ToLowerInvariant()
      } finally {$entryHash.Dispose()}
     } finally {$inputStream.Dispose()}
     if ($directory) {$entries.Add([ordered]@{name=$entry.FullName;kind='directory'})}
     else {$entries.Add([ordered]@{name=$entry.FullName;kind='file';size=$length.ToString([Globalization.CultureInfo]::InvariantCulture);digest=$digest})}
    }
   } finally {$zip.Dispose()}
   $stream.Position=0
   if ([BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() -cne $ExpectedDigest) {throw 'Archive changed.'}
   [Console]::WriteLine(([ordered]@{schema=1;archiveDigest=$ExpectedDigest;entries=@($entries.ToArray())}|ConvertTo-Json -Compress -Depth 5))
  } finally {$sha.Dispose()}
 } finally {$stream.Dispose()}
} catch {
 [Console]::Error.WriteLine('Archived upload comparison unavailable.')
 exit 1
}
