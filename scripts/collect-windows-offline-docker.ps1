# Collect Docker Desktop only for authorized internal installation.
# Do not redistribute the output in public release artifacts.
param([Parameter(Mandatory=$true)][string]$OfficialInstaller,[Parameter(Mandatory=$true)][string]$ExpectedSha256,[Parameter(Mandatory=$true)][string]$OutputDirectory,[switch]$ConfirmInternalUse)
$ErrorActionPreference='Stop'
if (-not $ConfirmInternalUse) {throw 'Explicit confirmation of authorized internal use is required.'}
if ($ExpectedSha256 -cnotmatch '^[a-f0-9]{64}$') {throw 'Supply the independently verified publisher SHA-256.'}
if (Test-Path -LiteralPath $OutputDirectory) {throw 'Output directory already exists.'}
$source=Get-Item -LiteralPath $OfficialInstaller
if ($source.PSIsContainer -or ($source.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid installer source.'}
if ((Get-FileHash -LiteralPath $source.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $ExpectedSha256) {throw 'Publisher checksum mismatch.'}
[void][IO.Directory]::CreateDirectory($OutputDirectory)
$runtime=Join-Path $OutputDirectory 'installer-runtime'
[void][IO.Directory]::CreateDirectory($runtime)
Copy-Item -LiteralPath $source.FullName -Destination (Join-Path $runtime 'docker-desktop-windows-x64.exe')
[IO.File]::WriteAllText((Join-Path $runtime 'docker-desktop-windows-x64.sha256'),$ExpectedSha256)
. (Join-Path $PSScriptRoot 'windows-offline-docker.ps1')
[void](Get-ArsOfflineDockerInstaller $OutputDirectory)
Write-Output 'Verified internal Docker payload prepared. No software installed. Do not publish or redistribute.'
