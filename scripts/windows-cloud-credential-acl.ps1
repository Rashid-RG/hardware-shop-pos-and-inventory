# Dedicated app-owned credential storage only; never change legacy config ACLs.
param([Parameter(Mandatory=$true)][ValidateSet('Create','Verify')][string]$Mode,[ValidateSet('Drive','Account')][string]$Store='Drive')
$ErrorActionPreference='Stop'
if (-not $env:LOCALAPPDATA -or $env:LOCALAPPDATA -notmatch '^[A-Za-z]:[\\/]') {throw 'Local user profile unavailable.'}
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$folder=Join-Path $state $(if ($Store -eq 'Account') {'account-credentials'} else {'cloud-credentials'})
$user=[Security.Principal.WindowsIdentity]::GetCurrent().User
$system=New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
function Assert-PlainDirectory([string]$Path) {
 $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
 if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Redirected credential storage rejected.'}
}
$cursor=$state
while ($cursor) {
 Assert-PlainDirectory $cursor
 $cursor=Split-Path -Parent $cursor
}
if ($Mode -eq 'Create') {
 # New-Item without -Force fails when another setup has already created it.
 [void](New-Item -Path $folder -ItemType Directory -ErrorAction Stop)
 Assert-PlainDirectory $folder
 $acl=New-Object Security.AccessControl.DirectorySecurity
 $acl.SetOwner($user)
 $acl.SetAccessRuleProtection($true,$false)
 foreach ($sid in @($user,$system)) {
  $rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  [void]$acl.AddAccessRule($rule)
 }
 Set-Acl -LiteralPath $folder -AclObject $acl
}
Assert-PlainDirectory $folder
$allowed=@($user.Value,$system.Value)
function Assert-PrivateAcl([string]$Path,[bool]$IsRoot) {
 $acl=Get-Acl -LiteralPath $Path
 if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $user.Value) {throw 'Unexpected credential owner.'}
 if ($IsRoot -and -not $acl.AreAccessRulesProtected) {throw 'Credential directory inheritance must be disabled.'}
 $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
 if (-not $rules.Count) {throw 'Credential ACL missing.'}
 foreach ($r in $rules) {
  if ($r.IdentityReference.Value -notin $allowed -or $r.AccessControlType -ne 'Allow') {throw 'Unexpected credential access rule.'}
 }
 if (-not @($rules | Where-Object {$_.IdentityReference.Value -eq $user.Value -and ($_.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -eq [Security.AccessControl.FileSystemRights]::FullControl}).Count) {throw 'Owner credential access missing.'}
}
Assert-PrivateAcl $folder $true
# Traverse only plain directories; do not recurse through a junction.
$pending=New-Object 'System.Collections.Generic.Stack[string]'
$pending.Push($folder)
while ($pending.Count) {
 $dir=$pending.Pop()
 foreach ($item in @(Get-ChildItem -LiteralPath $dir -Force)) {
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Redirected credential member rejected.'}
  Assert-PrivateAcl $item.FullName $false
  if ($item.PSIsContainer) {$pending.Push($item.FullName)}
 }
}
