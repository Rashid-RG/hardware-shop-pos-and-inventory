# Internal DPAPI storage for account credentials. Secrets travel only over pipes.
param(
 [Parameter(Mandatory=$true)][ValidateSet('Write','Read')][string]$Mode,
 [Parameter(Mandatory=$true)][ValidatePattern('^(pending|device|recovery)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$')][string]$Record
)
$ErrorActionPreference='Stop'
$stage='initialize'
try {
 Add-Type -AssemblyName System.Security
 $folder=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor\account-credentials'
 $aclScript=Join-Path $PSScriptRoot 'windows-cloud-credential-acl.ps1'
 if ($Mode -eq 'Write' -and -not (Test-Path -LiteralPath $folder)) {
  $stage='create-acl'
  & $aclScript -Mode Create -Store Account
 }
 $stage='verify-acl'
 & $aclScript -Mode Verify -Store Account
 $file=Join-Path $folder ($Record+'.dpapi')
 $entropy=[Text.Encoding]::UTF8.GetBytes('RS Nextward ARS account record v1:'+ $Record)
 if ($Mode -eq 'Write') {
  # Bound the input before decryption or persistence. No command line secrets.
  $stage='read-pipe'
  $buffer=New-Object char[] 4097
  $used=0
  try {
   while ($used -lt $buffer.Length) {
    $n=[Console]::In.Read($buffer,$used,$buffer.Length-$used)
    if ($n -eq 0) {break}
    $used+=$n
   }
   if ($used -lt 1 -or $used -gt 4096) {throw 'Invalid credential input.'}
   $text=[string]::new($buffer,0,$used)
   $bytes=[Text.Encoding]::UTF8.GetBytes($text)
   try {
    $stage='protect'
    $encrypted=[Security.Cryptography.ProtectedData]::Protect($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    # No replacement, even after an interrupted write.
    $stage='write-file'
    $stream=[IO.File]::Open($file,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try {$stream.Write($encrypted,0,$encrypted.Length);$stream.Flush($true)} finally {$stream.Dispose()}
   } finally {[Array]::Clear($bytes,0,$bytes.Length)}
  } finally {[Array]::Clear($buffer,0,$buffer.Length)}
  $stage='verify-written-acl'
  & $aclScript -Mode Verify -Store Account
 } else {
  $stage='read-file'
  $item=Get-Item -LiteralPath $file -Force
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -lt 1 -or $item.Length -gt 65536) {throw 'Invalid protected account record.'}
  $stage='unprotect'
  $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  try {
   if ($bytes.Length -lt 1 -or $bytes.Length -gt 4096) {throw 'Invalid account record.'}
   [Console]::Write([Text.Encoding]::UTF8.GetString($bytes))
  } finally {[Array]::Clear($bytes,0,$bytes.Length)}
 }
} catch {[Console]::Error.WriteLine('Protected account credential unavailable: '+$stage);exit 1}
