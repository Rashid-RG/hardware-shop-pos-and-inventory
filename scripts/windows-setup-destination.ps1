# Copy verified package files only, into a new local user-selected destination.
function Assert-ArsPlainPath([string]$path) {
 $cursor=$path
 while ($cursor) {
  $item=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked installation paths are unsupported.' }
  $cursor=Split-Path -Parent $cursor
 }
}
function Copy-ArsPilotRelease([string]$source,[string]$destination) {
 $source=[IO.Path]::GetFullPath($source).TrimEnd('\')
 $destination=[IO.Path]::GetFullPath($destination).TrimEnd('\')
 if ($source -notmatch '^[A-Za-z]:\\' -or $destination -notmatch '^[A-Za-z]:\\') { throw 'Choose a local installation folder.' }
 if ($destination -ieq $source -or $destination.StartsWith($source+'\',[StringComparison]::OrdinalIgnoreCase) -or $source.StartsWith($destination+'\',[StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $destination)) { throw 'Installation folder must be new and separate from the downloaded package.' }
 Assert-ArsPlainPath $source
 Assert-ArsPlainPath (Split-Path -Parent $destination)
 $manifestPath=Join-Path $source 'PILOT-FILES.json'
 Assert-ArsPlainPath $manifestPath
 $manifest=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
 $records=@($manifest.PSObject.Properties)
 foreach ($required in @('package.json','package-lock.json','scripts/setup-wizard.ps1','Launch-Hardware-POS.vbs','PILOT-RELEASE.json')) {
  if ($required -cnotin $records.Name) { throw 'Required package file missing.' }
 }
 $verified=0
 $seen=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
 foreach ($record in $records) {
  $name=$record.Name
  if ($name -match '[\\:*?"<>|\x00-\x1f]' -or $name.StartsWith('/') -or $name -match '(^|/)(\.{1,2}|\.git|node_modules|dist|uploads|backups|\.env\.local|\.ars-node-runtime)(/|$)' -or $name -match '(^|/)[^/]*[. ](/|$)' -or $name -match '(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|/|$)' -or $name.Contains('//') -or -not $seen.Add($name)) { throw 'Unsafe or duplicate package path.' }
  if ($record.Value.sha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid package checksum.' }
  $file=Join-Path $source $name
  Assert-ArsPlainPath $file
  if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $record.Value.sha256) { throw "Package integrity mismatch: $name" }
  $verified++
  if ($script:progressForm -and ($verified % 10 -eq 0 -or $verified -eq $records.Count)) {
   $script:elapsedText.Text="Verified $verified of $($records.Count) files"
   [Windows.Forms.Application]::DoEvents()
  }
 }
 # Never overwrite an existing file. Retain incomplete copies on failure.
 New-Item -ItemType Directory -Path $destination -ErrorAction Stop | Out-Null
 $copied=0
 foreach ($record in $records) {
  $target=Join-Path $destination $record.Name
  [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
  [IO.File]::Copy((Join-Path $source $record.Name),$target,$false)
  if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ine $record.Value.sha256) { throw 'Copied file integrity mismatch.' }
  $copied++
  if ($script:progressForm -and ($copied % 10 -eq 0 -or $copied -eq $records.Count)) {
   $script:elapsedText.Text="Copied and verified $copied of $($records.Count) files"
   [Windows.Forms.Application]::DoEvents()
  }
 }
 [IO.File]::Copy($manifestPath,(Join-Path $destination 'PILOT-FILES.json'),$false)
}

# Recovery is deliberately non-destructive. Never execute, merge, rename or
# delete files from an earlier attempt. Only offer a fresh sibling destination.
function Get-ArsRecoveryDestination([string]$destination) {
 $destination=[IO.Path]::GetFullPath($destination).TrimEnd('\')
 if (-not (Test-Path -LiteralPath $destination)) { return $destination }
 Assert-ArsPlainPath $destination
 if (-not (Test-Path -LiteralPath $destination -PathType Container)) { throw 'Installation destination is occupied by a file.' }
 foreach ($name in @('.env.local','uploads','backups','node_modules','dist','.installer-cache','.ars-node-runtime')) {
  if (Test-Path -LiteralPath (Join-Path $destination $name)) { throw 'An existing or later-stage installation was detected. Setup will not modify it. Contact RS Nextward support.' }
 }
 foreach ($name in @('PILOT-FILES.json','PILOT-RELEASE.json','package.json','scripts/setup-wizard.ps1')) {
  $file=Join-Path $destination $name
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'The occupied folder cannot be recognized as an earlier setup attempt. Choose a different parent folder.' }
  Assert-ArsPlainPath $file
 }
 $parent=Split-Path -Parent $destination
 Assert-ArsPlainPath $parent
 $candidate=Join-Path $parent ('ARS-Retry-'+[guid]::NewGuid().ToString('N').Substring(0,8))
 if (Test-Path -LiteralPath $candidate) { throw 'Recovery destination is occupied. Reopen Setup.' }
 return $candidate
}
