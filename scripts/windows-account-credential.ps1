# Internal DPAPI storage for account credentials. Secrets travel only over pipes.
param(
 [Parameter(Mandatory=$true)][ValidateSet('Write','Read')][string]$Mode,
 [Parameter(Mandatory=$true)][ValidatePattern('^(pending|device|recovery|mailbootstrap|mailnext|mailbinding|mailstage|mailrenew|mailnotice)-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$')][string]$Record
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
    # An elevated Windows token can default to Administrators as file
    # owner even inside a directory owned by the actual user. Set the
    # owner and restricted access descriptor on the CreateNew operation.
    $user=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $system=[Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $security=[Security.AccessControl.FileSecurity]::new()
    $security.SetOwner($user)
    $security.SetAccessRuleProtection($true,$false)
    foreach ($sid in @($user,$system)) {
     $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow))
    }
    $stream=[IO.FileStream]::new($file,[IO.FileMode]::CreateNew,[Security.AccessControl.FileSystemRights]::FullControl,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$security)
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
 } catch {
 # Only predetermined error labels may leave this process. Never print
 # exception messages, invocation lines, paths, input, or DPAPI output.
 $reason='other'
 switch -Exact ($_.Exception.Message) {
  'Unexpected credential owner.' {$reason='owner'}
  'Credential directory inheritance must be disabled.' {$reason='inheritance'}
  'Credential ACL missing.' {$reason='acl-missing'}
  'Unexpected credential access rule.' {$reason='access-rule'}
  'Owner credential access missing.' {$reason='owner-access'}
  'Redirected credential storage rejected.' {$reason='redirected-directory'}
  'Redirected credential member rejected.' {$reason='redirected-member'}
  'Invalid credential input.' {$reason='input'}
  'Invalid protected account record.' {$reason='record'}
  'Invalid account record.' {$reason='decoded-record'}
  default {
   if ($_.Exception -is [System.UnauthorizedAccessException]) {$reason='access-denied'}
   elseif ($_.Exception -is [System.IO.IOException]) {$reason='io'}
   elseif ($_.Exception -is [System.Management.Automation.ItemNotFoundException]) {$reason='missing'}
   elseif ($_.Exception.InnerException -is [System.Security.Cryptography.CryptographicException] -or $_.Exception -is [System.Security.Cryptography.CryptographicException]) {$reason='cryptographic'}
  }
 }
 [Console]::Error.WriteLine('Protected account credential unavailable: '+$stage+' / '+$reason);exit 1
}
