# Extract only the five already compiled native update components from the
# exact validated installer payload. No credentials, signing key or live data.
param([Parameter(Mandatory=$true)][string]$Payload,[Parameter(Mandatory=$true)][string]$Commit,[Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
if ($Commit -cnotmatch '^[a-f0-9]{40}$' -or (git rev-parse HEAD).Trim() -cne $Commit -or $LASTEXITCODE -ne 0) {throw 'Exact checked-out commit required.'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$names=@('installer-runtime/maintenance-supervisor.exe','installer-runtime/desktop-host/ARS-Distributors.exe','installer-runtime/desktop-host/Microsoft.Web.WebView2.Core.dll','installer-runtime/desktop-host/Microsoft.Web.WebView2.WinForms.dll','installer-runtime/desktop-host/WebView2Loader.dll')
$zip=[IO.Compression.ZipFile]::OpenRead($Payload)
$work=Join-Path ([IO.Path]::GetTempPath()) ('ars-native-update-'+[guid]::NewGuid().ToString('N'))
try {
  if (Test-Path -LiteralPath $Destination) {throw 'Native artifact destination already exists.'}
  [void][IO.Directory]::CreateDirectory($work)
  function Read-EntryJson([string]$Name,[int]$Limit) {
    $entries=@($zip.Entries|Where-Object FullName -ceq ('ARS-Distributor/'+$Name))
    if ($entries.Count -ne 1 -or $entries[0].Length -lt 1 -or $entries[0].Length -gt $Limit) {throw 'Native artifact source evidence missing.'}
    $reader=New-Object IO.StreamReader($entries[0].Open())
    try {return ($reader.ReadToEnd()|ConvertFrom-Json)} finally {$reader.Dispose()}
  }
  $release=Read-EntryJson 'PILOT-RELEASE.json' 4096
  $manifest=Read-EntryJson 'PILOT-FILES.json' 16777216
  $package=Read-EntryJson 'package.json' 65536
  if ($release.commit -cne $Commit -or $release.liveUpdatesApproved -ne $false -or $package.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+$') {throw 'Native artifact source release mismatch.'}
  $records=[ordered]@{}
  foreach ($name in $names) {
    $entries=@($zip.Entries|Where-Object FullName -ceq ('ARS-Distributor/'+$name))
    $record=$manifest.PSObject.Properties[$name]
    if ($entries.Count -ne 1 -or $entries[0].Length -lt 2 -or $entries[0].Length -gt 20MB -or -not $record -or $record.Value.sha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Native component missing from validated installer payload.'}
    $target=Join-Path $work $name
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entries[0],$target,$false)
    $hash=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -cne $record.Value.sha256) {throw 'Native component differs from installer manifest.'}
    $stream=[IO.File]::OpenRead($target)
    try {if ($stream.ReadByte() -ne 77 -or $stream.ReadByte() -ne 90) {throw 'Invalid native PE component.'}} finally {$stream.Dispose()}
    $records[$name]=$hash
  }
  $receipt=[ordered]@{schema=1;kind='windows-update-native-components';commit=$Commit;version=$package.version;files=$records;activationAllowed=$false}
  [IO.File]::WriteAllText((Join-Path $work 'native-components.json'),($receipt|ConvertTo-Json -Depth 5 -Compress),(New-Object Text.UTF8Encoding($false)))
  [void][IO.Directory]::CreateDirectory($Destination)
  $output=Join-Path $Destination 'windows-native-components.zip'
  # Write forward-slash archive names explicitly; older .NET Framework
  # CreateFromDirectory can use backslashes in ZIP member names.
  $artifact=[IO.Compression.ZipFile]::Open($output,[IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($name in ($names+@('native-components.json'))) {
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($artifact,(Join-Path $work $name),$name)
    }
  } finally {$artifact.Dispose()}
  $checksum=(Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
  [IO.File]::WriteAllText(($output+'.sha256'),($checksum+'  windows-native-components.zip'+[Environment]::NewLine))
} finally {$zip.Dispose();if(Test-Path -LiteralPath $work){Remove-Item -LiteralPath $work -Recurse -Force}}
