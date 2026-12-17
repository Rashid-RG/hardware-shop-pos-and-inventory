# Current-stage progress measures completed files, not estimated elapsed time.
function Publish-ArsCopyProgress([string]$label,[int]$completed,[int]$total) {
 if (-not $script:progressForm) { return }
 $percent=[int][Math]::Floor(100.0*$completed/[Math]::Max(1,$total))
 $script:stageActivity.Style='Continuous'
 $script:stageActivity.Value=[Math]::Min(100,$percent)
 $script:elapsedText.Text=('{0}: {1} of {2} files ({3}%)' -f $label,$completed,$total,$percent)
 [Windows.Forms.Application]::DoEvents()
}
# Copy verified package files only, into a new local user-selected destination.
function Assert-ArsPlainPath([string]$path) {
 $cursor=$path
 while ($cursor) {
  $item=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked installation paths are unsupported.' }
  $cursor=Split-Path -Parent $cursor
 }
}
# Conservative planning floor, not a prediction of Docker's eventual VHD size.
function Assert-ArsFreeBytes([string]$drive,[long]$available,[long]$required) {
 if ($required -lt 0 -or $available -lt 0) {throw 'Invalid disk-space observation.'}
 if ($available -lt $required) {
  throw ('Not enough free disk space on {0}. Required: {1:N2} GB; available: {2:N2} GB. Free space and reopen Setup. Existing business files will be retained.' -f $drive,($required/1GB),($available/1GB))
 }
}
function Assert-ArsSetupDiskSpace([string]$path,[long]$required) {
 $volume=[IO.Path]::GetPathRoot([IO.Path]::GetFullPath($path))
 $drive=New-Object IO.DriveInfo($volume)
 if (-not $drive.IsReady -or $drive.DriveType -ne [IO.DriveType]::Fixed) {throw 'Choose a ready local fixed drive for ARS setup.'}
 Assert-ArsFreeBytes $drive.Name $drive.AvailableFreeSpace $required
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
 Publish-ArsCopyProgress "Verifying" 0 $records.Count
 $verified=0
 [long]$copyBytes=(Get-Item -LiteralPath $manifestPath).Length
 $seen=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
 foreach ($record in $records) {
  $name=$record.Name
  if ($name -match '[\\:*?"<>|\x00-\x1f]' -or $name.StartsWith('/') -or $name -match '(^|/)(\.{1,2}|\.git|node_modules|dist|uploads|backups|\.env\.local|\.ars-node-runtime)(/|$)' -or $name -match '(^|/)[^/]*[. ](/|$)' -or $name -match '(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|/|$)' -or $name.Contains('//') -or -not $seen.Add($name)) { throw 'Unsafe or duplicate package path.' }
  if ($record.Value.sha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid package checksum.' }
  $file=Join-Path $source $name
  Assert-ArsPlainPath $file
  if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $record.Value.sha256) { throw "Package integrity mismatch: $name" }
  $copyBytes+=(Get-Item -LiteralPath $file).Length
  $verified++
  if ($script:progressForm -and ($verified % 10 -eq 0 -or $verified -eq $records.Count)) {
   Publish-ArsCopyProgress "Verified" $verified $records.Count
  }
 }
 # Never overwrite an existing file. Retain incomplete copies on failure.
 $reserve=if ($script:arsFreshSetupReserve) {[long]$script:arsFreshSetupReserve} else {256MB}
 Assert-ArsSetupDiskSpace $destination ($copyBytes+$reserve)
 New-Item -ItemType Directory -Path $destination -ErrorAction Stop | Out-Null
 Publish-ArsCopyProgress "Copying" 0 ($records.Count+1)
 $copied=0
 foreach ($record in $records) {
  $target=Join-Path $destination $record.Name
  [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
  [IO.File]::Copy((Join-Path $source $record.Name),$target,$false)
  if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ine $record.Value.sha256) { throw 'Copied file integrity mismatch.' }
  $copied++
  if ($script:progressForm -and ($copied % 10 -eq 0 -or $copied -eq $records.Count)) {
   Publish-ArsCopyProgress "Copied and verified" $copied ($records.Count+1)
  }
 }
 [IO.File]::Copy($manifestPath,(Join-Path $destination 'PILOT-FILES.json'),$false)
 if ((Get-FileHash -LiteralPath $manifestPath).Hash -ne (Get-FileHash -LiteralPath (Join-Path $destination 'PILOT-FILES.json')).Hash) { throw 'Copied manifest integrity mismatch.' }
 Publish-ArsCopyProgress 'Copied and verified' ($records.Count+1) ($records.Count+1)
}

# Recovery is deliberately non-destructive. Never execute, merge, rename or
# delete files from an earlier attempt. Only offer a fresh sibling destination.
# Generated dependencies and build output do not authorize reuse: fresh setup
# must independently verify Docker inventory and registration before copying.
function Get-ArsRecoveryDestination([string]$destination) {
 $destination=[IO.Path]::GetFullPath($destination).TrimEnd('\')
 if (-not (Test-Path -LiteralPath $destination)) { return $destination }
 Assert-ArsPlainPath $destination
 if (-not (Test-Path -LiteralPath $destination -PathType Container)) { throw 'Installation destination is occupied by a file.' }
 foreach ($name in @('.env.local','uploads','backups')) {
  if (Test-Path -LiteralPath (Join-Path $destination $name)) { throw 'An existing configured installation was detected. Setup will not modify it. Contact RS Nextward support.' }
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

# Resolve one executable without concatenating multiple PATH matches.
# Reject linked paths before execution; retain the installed path checks.
function Resolve-ArsPlainNodeExecutable {
 $candidates=@(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue)
 foreach ($candidate in $candidates) {
  $path=[string]$candidate.Source
  if (-not $path -or $path -notmatch '^[A-Za-z]:\\' -or (Split-Path -Leaf $path) -ine 'node.exe') {continue}
  try {
   Assert-ArsPlainPath $path
   if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {continue}
   # Inspect file version without executing an unvalidated candidate.
   $version=(Get-Item -LiteralPath $path -ErrorAction Stop).VersionInfo
   if (-not (($version.FileMajorPart -eq 22 -and $version.FileMinorPart -ge 12) -or $version.FileMajorPart -eq 24)) {continue}
   return $path
  } catch {continue}
 }
 throw 'No supported non-linked Node.js executable was found. Contact RS Nextward support.'
}

# Record only fixed diagnostic identifiers, never exception messages or credentials.
# Do not create or modify installation/recovery state; logging is best effort.
function Write-ArsDesktopFailure([string]$component,[string]$stage) {
 try {
  $allowedStages=@('startup','review','operation')
  if ($component -ceq 'desktop-start') {
    $allowedStages+=@('config-review','config-mismatch','server-start','awaiting-ready','exit-no-checkpoint','exit-before-ready','desktop-window','missing-checkpoint')
  }
  if ($component -cnotin @('maintenance','update','desktop-start') -or $stage -cnotin $allowedStages) {return}
  $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
  Assert-ArsPlainPath $state
  $name='diagnostic-'+$component+'-'+[guid]::NewGuid().ToString('N')+'.log'
  $path=Join-Path $state $name
  $stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {
   $line=[DateTime]::UtcNow.ToString('o')+' '+$component+' '+$stage+[Environment]::NewLine
   $bytes=[Text.Encoding]::UTF8.GetBytes($line)
   $stream.Write($bytes,0,$bytes.Length)
  } finally {$stream.Dispose()}
 } catch {}
}
