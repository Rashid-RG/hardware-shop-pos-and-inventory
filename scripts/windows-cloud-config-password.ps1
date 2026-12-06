# Fixed per-user DPAPI password helper. Only Read emits the password to rclone's pipe.
param([Parameter(Mandatory=$true)][ValidateSet('Create','Read')][string]$Mode)
$ErrorActionPreference='Stop'
try {
 Add-Type -AssemblyName System.Security
 & (Join-Path $PSScriptRoot 'windows-cloud-credential-acl.ps1') -Mode Verify
 $folder=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\cloud-credentials'
 $file=Join-Path $folder 'config-password.dpapi'
 $entropy=[Text.Encoding]::UTF8.GetBytes('RS Nextward ARS cloud config v1')
 if ($Mode -eq 'Create') {
  $bytes=New-Object byte[] 32
  $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  try {
   $protected=[Security.Cryptography.ProtectedData]::Protect($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
   $stream=[IO.File]::Open($file,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
   try { $stream.Write($protected,0,$protected.Length); $stream.Flush($true) } finally { $stream.Dispose() }
  } finally { [Array]::Clear($bytes,0,$bytes.Length) }
 } else {
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid protected password file.'}
  $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  try {
   if ($bytes.Length -ne 32) {throw 'Invalid protected password.'}
   [Console]::WriteLine([Convert]::ToBase64String($bytes))
  } finally { [Array]::Clear($bytes,0,$bytes.Length) }
 }
} catch { [Console]::Error.WriteLine('Managed cloud credential password unavailable.'); exit 1 }
