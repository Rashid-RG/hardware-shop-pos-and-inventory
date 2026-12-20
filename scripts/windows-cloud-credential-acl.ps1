# Dedicated app-owned credential storage only; never change legacy config ACLs.
param([Parameter(Mandatory=$true)][ValidateSet('Create','Verify')][string]$Mode,[ValidateSet('Drive','Account','OAuth')][string]$Store='Drive')
$ErrorActionPreference='Stop'
if (-not $env:LOCALAPPDATA -or $env:LOCALAPPDATA -notmatch '^[A-Za-z]:[\\/]') {throw 'Local user profile unavailable.'}
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$folder=Join-Path $state $(if ($Store -eq 'Account') {'account-credentials'} elseif ($Store -eq 'OAuth') {'drive-oauth'} else {'cloud-credentials'})
$user=[Security.Principal.WindowsIdentity]::GetCurrent().User
$system=[Security.Principal.SecurityIdentifier]::new('S-1-5-18')
function Assert-PlainDirectory([string]$Path) {
 $attributes=[IO.File]::GetAttributes($Path)
 if (-not ($attributes -band [IO.FileAttributes]::Directory) -or ($attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Redirected credential storage rejected.'}
}
# Walk actual filesystem ancestors, including the drive root. Avoid the
# PowerShell provider's Split-Path/Get-Item drive-root semantics.
$cursor=[IO.DirectoryInfo]::new($state)
while ($null -ne $cursor) {
 Assert-PlainDirectory $cursor.FullName
 $cursor=$cursor.Parent
}
if ($Mode -eq 'Create') {
 if (Test-Path -LiteralPath $folder) {throw 'Credential directory already exists.'}
 # Construct the explicit descriptor before creating the directory. The
 # .NET Framework overload supplies it at creation, rather than briefly
 # exposing an inherited directory and changing it with Set-Acl afterward.
 $acl=[Security.AccessControl.DirectorySecurity]::new()
 $acl.SetOwner($user)
 $acl.SetAccessRuleProtection($true,$false)
 $inheritance=[Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
 foreach ($sid in @($user,$system)) {
  $rule=[Security.AccessControl.FileSystemAccessRule]::new(
   $sid,[Security.AccessControl.FileSystemRights]::FullControl,
   $inheritance,[Security.AccessControl.PropagationFlags]::None,
   [Security.AccessControl.AccessControlType]::Allow)
  $acl.AddAccessRule($rule)
 }
 [void][IO.Directory]::CreateDirectory($folder,$acl)
 # CreateDirectory does not replace an existing directory's descriptor in
 # a race. The full owner/ACL/reparse verification below is still mandatory.
}
Assert-PlainDirectory $folder
$allowed=@($user.Value,$system.Value)
function Assert-PrivateAcl([string]$Path,[bool]$IsRoot) {
 $sections=[Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Access
 $attributes=[IO.File]::GetAttributes($Path)
 if ($attributes -band [IO.FileAttributes]::Directory) {
  $acl=[IO.Directory]::GetAccessControl($Path,$sections)
 } else {
  $acl=[IO.File]::GetAccessControl($Path,$sections)
 }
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
