# Separate execution storage from the user-owned application and runtime.
# This is a read-only policy check. It neither grants execution nor changes ACLs.
$script:ArsToolkitPrivilegedOwners=@('S-1-5-18','S-1-5-32-544','S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
function Get-ArsProtectedToolkitBase {
 $programFiles=[Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
 if (-not [Environment]::Is64BitProcess -or $programFiles -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($programFiles).TrimEnd('\') -ine $programFiles) {throw 'Native Program Files storage required.'}
 return (Join-Path $programFiles 'RS Nextward ARS Maintenance Toolkits')
}
function Assert-ArsProtectedToolkitDescriptor($Acl,[switch]$Ancestor,[switch]$Root) {
 if ($null -eq $Acl) {throw 'Missing protected toolkit ACL.'}
 $raw=New-Object Security.AccessControl.RawSecurityDescriptor($Acl.GetSecurityDescriptorBinaryForm(),0)
 if ($null -eq $raw.Owner -or $raw.Owner.Value -cnotin $script:ArsToolkitPrivilegedOwners -or $null -eq $raw.DiscretionaryAcl) {throw 'Toolkit protected storage requires privileged ownership and an explicit DACL.'}
 if ($Root -and -not $Acl.AreAccessRulesProtected) {throw 'Protected toolkit root requires a non-inherited ACL.'}
 # At an ancestor prevent replacement of the next component, not merely
 # creation of unrelated siblings. At the toolkit tree prevent all writes.
 # Raw ACE masks are checked rather than relying on translated account names
 # or ignoring callback/object-specific ACEs through GetAccessRules.
 $mask=if ($Ancestor) {[long]0x500D0040} else {[long]0x500D0156}
 foreach ($ace in $raw.DiscretionaryAcl) {
  if ($ace -isnot [Security.AccessControl.CommonAce] -or $ace.IsCallback) {throw 'Unsupported protected toolkit access rule.'}
  if ($ace.AceQualifier -notin @([Security.AccessControl.AceQualifier]::AccessAllowed,[Security.AccessControl.AceQualifier]::AccessDenied)) {throw 'Unsupported protected toolkit access rule.'}
  if ($ace.AceQualifier -ne [Security.AccessControl.AceQualifier]::AccessAllowed) {continue}
  if ($Ancestor -and ($ace.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly)) {continue}
  if ($ace.SecurityIdentifier.Value -cnotin $script:ArsToolkitPrivilegedOwners -and (([long]$ace.AccessMask -band $mask) -ne 0)) {throw 'Non-privileged principal can modify protected toolkit storage.'}
 }
}
function Get-ArsProtectedToolkitAncestorObservation([string]$Root) {
 $base=Get-ArsProtectedToolkitBase
 if ($Root -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($Root).TrimEnd('\') -ine $Root -or (Split-Path -Parent $Root) -ine $base -or (Split-Path -Leaf $Root) -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {throw 'Toolkit must be in its exact protected Program Files version directory.'}
 Assert-ArsPlainPath $Root
 $cursor=Split-Path -Parent $Root
 $records=New-Object 'System.Collections.Generic.List[string]'
 $sections=[Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Group -bor [Security.AccessControl.AccessControlSections]::Access
 while ($cursor) {
  $item=Get-Item -LiteralPath $cursor -Force
  if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid protected toolkit ancestor.'}
  $acl=Get-Acl -LiteralPath $cursor
  if ($cursor -ieq $base) {Assert-ArsProtectedToolkitDescriptor $acl -Root} else {Assert-ArsProtectedToolkitDescriptor $acl -Ancestor}
  $records.Add((@($cursor,$acl.GetSecurityDescriptorSddlForm($sections)) -join [char]9))
  $cursor=Split-Path -Parent $cursor
 }
 $sha=[Security.Cryptography.SHA256]::Create()
 try {return [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($records.ToArray() -join [char]10)))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
}
# A future verified launcher may run only as a non-elevated desktop user.
# Elevated staging/auditing is separate and never runs candidate code.
function Assert-ArsNonElevatedToolkitCaller {
 $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
 try {
  $principal=New-Object Security.Principal.WindowsPrincipal($identity)
  if ($identity.IsSystem -or $identity.User.Value -cin @('S-1-5-19','S-1-5-20') -or $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {throw 'Toolkit execution requires a non-elevated desktop user.'}
 } finally {$identity.Dispose()}
}

# The evidence directory is a fixed sibling of the protected version tree,
# not a path supplied by a package or untrusted registration.
function Get-ArsProtectedToolkitEvidence([string]$Version) {
 if ($Version -cnotmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {throw 'Exact stable toolkit version required.'}
 $root=Join-Path (Get-ArsProtectedToolkitBase) $Version
 $null=Get-ArsProtectedToolkitAncestorObservation $root
 $folder=Join-Path (Get-ArsProtectedToolkitBase) ($Version+'-evidence')
 Assert-ArsPlainPath $folder
 if (-not (Get-Item -LiteralPath $folder -Force).PSIsContainer) {throw 'Protected toolkit evidence directory required.'}
 Assert-ArsProtectedToolkitDescriptor (Get-Acl -LiteralPath $folder) -Root
 $expected=@('staging-observation.json','toolkit-inventory.json','toolkit-inventory.sig')
 $actual=@(Get-ChildItem -LiteralPath $folder -Force)
 if ($actual.Count -ne $expected.Count -or @($actual | Where-Object {$_.Name -cnotin $expected -or $_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)}).Count) {throw 'Unexpected protected toolkit evidence inventory.'}
 $result=[ordered]@{}
 $limits=@{'staging-observation.json'=8192;'toolkit-inventory.json'=64MB;'toolkit-inventory.sig'=16KB}
 foreach ($name in $expected) {
  $p=Join-Path $folder $name
  Assert-ArsPlainPath $p
  Assert-ArsProtectedToolkitDescriptor (Get-Acl -LiteralPath $p)
  $item=Get-Item -LiteralPath $p -Force
  if ($item.Length -lt 1 -or $item.Length -gt $limits[$name]) {throw 'Invalid protected toolkit evidence size.'}
  $result[$name]=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()
 }
 return [pscustomobject]@{root=$root;folder=$folder;digests=($result|ConvertTo-Json -Compress)}
}
