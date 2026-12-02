# Build Windows-specific payload from the validated pilot ZIP. No installation.
param([Parameter(Mandatory=$true)][string]$SourceZip,[Parameter(Mandatory=$true)][string]$OutputZip,[string]$InternalDockerPayload,[string]$InternalWebViewPayload,[switch]$ConfirmAuthorizedInternalUse)
$ErrorActionPreference='Stop'
$hosted=($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted')
if ($InternalDockerPayload -or $InternalWebViewPayload) {
 if ($hosted -or -not $ConfirmAuthorizedInternalUse -or -not $InternalDockerPayload -or -not $InternalWebViewPayload) {throw 'Complete Docker and WebView2 media required on an authorized internal release workstation.'}
} elseif (-not $hosted) {throw 'Hosted packaging runner required for standard packaging.'}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source=(Get-Item -LiteralPath $SourceZip).FullName
$output=[IO.Path]::GetFullPath($OutputZip)
if (Test-Path -LiteralPath $output) {throw 'Output already exists.'}
$tempBase=if ($hosted) {$env:RUNNER_TEMP} else {[IO.Path]::GetTempPath()}
$temp=Join-Path $tempBase ('ars-native-payload-'+[guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
try {
 $binary=Join-Path $temp 'maintenance-supervisor.exe'
 $compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
 $sources=@('windows-maintenance-job.cs','windows-maintenance-suspended-worker.cs','windows-maintenance-cancellation-bridge.cs','windows-maintenance-supervisor.cs') | ForEach-Object {Join-Path $PSScriptRoot $_}
 & $compiler /nologo /target:exe /optimize+ "/out:$binary" @sources
 if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $binary -PathType Leaf)) {throw 'Supervisor compilation failed.'}
 # Match the supported Node 22 runtime selected by the hosted runner.
 $version=(& node -p 'process.versions.node').Trim()
 if ($LASTEXITCODE -ne 0 -or $version -notmatch '^22\.(\d+)\.\d+$' -or [int]$Matches[1] -lt 12) {throw 'Unsupported packaging Node runtime.'}
 $runtime=Join-Path $temp 'installer-runtime'
 [void][IO.Directory]::CreateDirectory($runtime)
 $msi=Join-Path $runtime 'node-windows-x64.msi'
 $checksum=Join-Path $runtime 'node-windows-x64.sha256'
 $name="node-v$version-x64.msi"
 $base="https://nodejs.org/dist/v$version"
 Invoke-WebRequest -UseBasicParsing -Uri "$base/SHASUMS256.txt" -OutFile (Join-Path $temp 'SHASUMS256.txt')
 $lines=@(Get-Content -LiteralPath (Join-Path $temp 'SHASUMS256.txt') | Where-Object {$_ -cmatch ('^[a-f0-9]{64}\s+'+[regex]::Escape($name)+'$')})
 if ($lines.Count -ne 1) {throw 'Official Node MSI checksum unavailable.'}
 $expected=($lines[0] -split '\s+')[0]
 Invoke-WebRequest -UseBasicParsing -Uri "$base/$name" -OutFile $msi
 [IO.File]::WriteAllText($checksum,$expected)
 . (Join-Path $PSScriptRoot 'windows-offline-node.ps1')
 [void](Get-ArsOfflineNodeInstaller $temp)
 . (Join-Path $PSScriptRoot 'windows-bundle-rclone.ps1')
 Add-ArsRclonePayload $runtime
 if ($InternalDockerPayload) {
  . (Join-Path $PSScriptRoot 'windows-offline-docker.ps1')
  [void](Get-ArsOfflineDockerInstaller $InternalDockerPayload)
  foreach ($file in @('docker-desktop-windows-x64.exe','docker-desktop-windows-x64.sha256')) {
   Copy-Item -LiteralPath (Join-Path (Join-Path $InternalDockerPayload 'installer-runtime') $file) -Destination (Join-Path $runtime $file)
  }
  [void](Get-ArsOfflineDockerInstaller $temp)
  . (Join-Path $PSScriptRoot 'windows-offline-webview.ps1')
  if (-not (Get-ArsOfflineWebViewInstaller $InternalWebViewPayload)) {throw 'Verified standalone WebView2 installer required for internal offline media.'}
  foreach ($file in @('webview2-standalone-windows-x64.exe','webview2-standalone-windows-x64.sha256')) {
   Copy-Item -LiteralPath (Join-Path (Join-Path $InternalWebViewPayload 'installer-runtime') $file) -Destination (Join-Path $runtime $file)
  }
  [void](Get-ArsOfflineWebViewInstaller $temp)
 }
 [IO.File]::Copy($source,$output,$false)
 $archive=[IO.Compression.ZipFile]::Open($output,[IO.Compression.ZipArchiveMode]::Update)
 try {
  $prefix='ARS-Distributor/'
  $relative='installer-runtime/maintenance-supervisor.exe'
  $manifest=$archive.GetEntry($prefix+'PILOT-FILES.json')
  if (-not $manifest -or $archive.GetEntry($prefix+$relative)) {throw 'Unexpected payload entries.'}
  $reader=New-Object IO.StreamReader($manifest.Open())
  try {$records=$reader.ReadToEnd() | ConvertFrom-Json} finally {$reader.Dispose()}
  if ($records.PSObject.Properties[$relative]) {throw 'Duplicate supervisor manifest record.'}
  $hash=(Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash.ToLowerInvariant()
  $records | Add-Member -NotePropertyName $relative -NotePropertyValue ([ordered]@{sha256=$hash;mode=420})
  [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$binary,($prefix+$relative))
  $desktopIcon=Join-Path $temp 'ars-desktop.ico'
  $iconEntry=$archive.GetEntry($prefix+'public/ars-desktop.ico')
  if (-not $iconEntry) {throw 'Official desktop icon missing.'}
  [IO.Compression.ZipFileExtensions]::ExtractToFile($iconEntry,$desktopIcon)
  $desktopHost=Join-Path $temp 'desktop-host'
  & (Join-Path $PSScriptRoot 'build-windows-desktop-host.ps1') -Destination $desktopHost -Icon $desktopIcon
  foreach ($hostFile in @('ARS-Distributors.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')) {
   $hostRelative='installer-runtime/desktop-host/'+$hostFile
   $hostSource=Join-Path $desktopHost $hostFile
   if ($records.PSObject.Properties[$hostRelative] -or $archive.GetEntry($prefix+$hostRelative)) {throw 'Duplicate desktop host file.'}
   $hostHash=(Get-FileHash -LiteralPath $hostSource -Algorithm SHA256).Hash.ToLowerInvariant()
   $records | Add-Member -NotePropertyName $hostRelative -NotePropertyValue ([ordered]@{sha256=$hostHash;mode=420})
   [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$hostSource,($prefix+$hostRelative))
  }
  $runtimeFiles=@('node-windows-x64.msi','node-windows-x64.sha256','rclone-windows-x64/rclone.exe','rclone-windows-x64/COPYING','rclone-windows-x64/README.txt')
  if ($InternalDockerPayload) {
   if (-not $archive.GetEntry($prefix+'installer-runtime/offline-npm/offline-bundle.sig') -or -not $archive.GetEntry($prefix+'installer-runtime/offline-postgres/offline-bundle.sig')) {throw 'Internal offline archive must include both signed dependency bundles.'}
   $runtimeFiles+=@('docker-desktop-windows-x64.exe','docker-desktop-windows-x64.sha256','webview2-standalone-windows-x64.exe','webview2-standalone-windows-x64.sha256')
  }
  foreach ($name in $runtimeFiles) {
   $nodeRelative='installer-runtime/'+$name
   $nodeFile=Join-Path $runtime $name
   if ($records.PSObject.Properties[$nodeRelative] -or $archive.GetEntry($prefix+$nodeRelative)) {throw 'Duplicate Node payload entry.'}
   $nodeHash=(Get-FileHash -LiteralPath $nodeFile -Algorithm SHA256).Hash.ToLowerInvariant()
   $records | Add-Member -NotePropertyName $nodeRelative -NotePropertyValue ([ordered]@{sha256=$nodeHash;mode=420})
   [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$nodeFile,($prefix+$nodeRelative))
  }
  $manifest.Delete()
  $entry=$archive.CreateEntry($prefix+'PILOT-FILES.json')
  $writer=New-Object IO.StreamWriter($entry.Open(),(New-Object Text.UTF8Encoding($false)))
  try {$writer.Write(($records | ConvertTo-Json -Depth 5 -Compress))} finally {$writer.Dispose()}
 } finally {$archive.Dispose()}
 $check=[IO.Compression.ZipFile]::OpenRead($output)
 try {
  $entry=$check.GetEntry($prefix+$relative)
  $stream=$entry.Open()
  $sha=[Security.Cryptography.SHA256]::Create()
  try {$actual=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose();$stream.Dispose()}
  if ($actual -cne $hash) {throw 'Embedded supervisor checksum mismatch.'}
  # Read back the final embedded ZIP and the exact emitted manifest. Checking
  # the build directory alone would not detect a packaging omission.
  $embeddedManifest=$check.GetEntry($prefix+'PILOT-FILES.json')
  if (-not $embeddedManifest -or $embeddedManifest.Length -gt 16777216) {throw 'Embedded package manifest missing or invalid.'}
  $reader=New-Object IO.StreamReader($embeddedManifest.Open())
  try {$embeddedRecords=$reader.ReadToEnd()|ConvertFrom-Json} finally {$reader.Dispose()}
  foreach ($name in @('rclone.exe','COPYING','README.txt')) {
   $member='installer-runtime/rclone-windows-x64/'+$name
   $matches=@($check.Entries | Where-Object {$_.FullName -ceq ($prefix+$member)})
   $record=$embeddedRecords.PSObject.Properties[$member]
   if ($matches.Count -ne 1 -or $matches[0].Length -lt 1 -or $matches[0].Length -gt 200MB -or -not $record -or $record.Value.sha256 -cnotmatch '^[a-f0-9]{64}
} finally {Remove-Item -LiteralPath $temp -Recurse -Force}
) {throw 'Embedded backup utility inventory mismatch.'}
   $stream=$matches[0].Open()
   $sha=[Security.Cryptography.SHA256]::Create()
   try {$actual=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose();$stream.Dispose()}
   if ($actual -cne $record.Value.sha256) {throw 'Embedded backup utility checksum mismatch.'}
  }
 } finally {$check.Dispose()}
} finally {Remove-Item -LiteralPath $temp -Recurse -Force}
