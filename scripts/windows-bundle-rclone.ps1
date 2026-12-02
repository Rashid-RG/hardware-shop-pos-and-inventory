# Build-time only; never download a dependency on the customer's computer.
# Pinned archive SHA256 from the Microsoft WinGet Rclone.Rclone 1.76.0 x64 manifest.
function Add-ArsRclonePayload([string]$Runtime) {
 $version='1.76.0'
 $expected='8b4fd2737ade4e70c057ef4a49deb7cffe94b0fb9d7587c189d149823f21a1dc'
 $name="rclone-v$version-windows-amd64"
 $zip=Join-Path $Runtime ($name+'.zip')
 $folder=Join-Path $Runtime 'rclone-windows-x64'
 if ((Test-Path -LiteralPath $zip) -or (Test-Path -LiteralPath $folder)) {throw 'Unexpected existing rclone build payload.'}
 try {
  Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/rclone/rclone/releases/download/v$version/$name.zip" -OutFile $zip
  if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expected) {throw 'Pinned rclone publisher archive checksum mismatch.'}
  [void][IO.Directory]::CreateDirectory($folder)
  $archive=[IO.Compression.ZipFile]::OpenRead($zip)
  try {
   foreach ($file in @('rclone.exe','README.txt')) {
    $zipEntries=@($archive.Entries | Where-Object {$_.FullName -ceq ($name+'/'+$file)})
    if ($zipEntries.Count -ne 1 -or $zipEntries[0].Length -le 0 -or $zipEntries[0].Length -gt 200MB) {throw 'Unexpected rclone archive member.'}
    [IO.Compression.ZipFileExtensions]::ExtractToFile($zipEntries[0],(Join-Path $folder $file),$false)
   }
  } finally {$archive.Dispose()}
  # Preserve the upstream MIT notice as shipped with our distribution.
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../docs/third-party/rclone-COPYING.txt') -Destination (Join-Path $folder 'COPYING')
  $output=@(& (Join-Path $folder 'rclone.exe') version)
  if ($LASTEXITCODE -ne 0 -or $output[0] -cne "rclone v$version") {throw 'Bundled rclone version probe failed.'}
 } finally {if (Test-Path -LiteralPath $zip) {Remove-Item -LiteralPath $zip -Force}}
}
