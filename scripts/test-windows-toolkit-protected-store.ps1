# Native Windows ACL policy fixtures. No live filesystem or ACL changes.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
. (Join-Path $PSScriptRoot 'windows-toolkit-protected-store.ps1')
function New-Fixture([string]$Sddl) {
 $acl=New-Object Security.AccessControl.DirectorySecurity
 $acl.SetSecurityDescriptorSddlForm($Sddl)
 return $acl
}
function Assert-Rejected([scriptblock]$Action) {
 $failed=$false
 try {& $Action} catch {$failed=$true}
 if (-not $failed) {throw 'Unsafe protected toolkit policy fixture was accepted.'}
}
$clean=New-Fixture 'O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)'
Assert-ArsProtectedToolkitDescriptor $clean -Root
Assert-ArsProtectedToolkitDescriptor $clean
$desktopSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
# A current user's write access is unsafe even when the old LocalAppData
# policy accepted that user as trusted. Admin/SYSTEM fixture owners are safe.
if ($desktopSid -cnotin $script:ArsToolkitPrivilegedOwners) {
 $unsafe=New-Fixture ('O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;;0x2;;;'+$desktopSid+')')
 Assert-Rejected {Assert-ArsProtectedToolkitDescriptor $unsafe -Root}
 $userOwner=New-Fixture ('O:'+$desktopSid+'G:BAD:P(A;;FA;;;BA)')
 Assert-Rejected {Assert-ArsProtectedToolkitDescriptor $userOwner}
}
foreach ($mask in @('0x2','0x4','0x10','0x40','0x100','0x10000','0x40000','0x80000','0x40000000','0x10000000')) {
 $bad=New-Fixture ('O:BAG:BAD:P(A;;FA;;;BA)(A;;'+$mask+';;;WD)')
 Assert-Rejected {Assert-ArsProtectedToolkitDescriptor $bad}
}
# Ancestors may allow creation of unrelated siblings, but not deletion
# or ACL changes permitting replacement of the selected component.
$ancestor=New-Fixture 'O:BAG:BAD:(A;;FA;;;BA)(A;;0x4;;;BU)(A;OICIIO;FA;;;CO)'
Assert-ArsProtectedToolkitDescriptor $ancestor -Ancestor
$deleteChild=New-Fixture 'O:BAG:BAD:(A;;FA;;;BA)(A;;0x40;;;BU)'
Assert-Rejected {Assert-ArsProtectedToolkitDescriptor $deleteChild -Ancestor}
$inherit=New-Fixture 'O:BAG:BAD:(A;;FA;;;BA)(A;;0x1200a9;;;BU)'
Assert-Rejected {Assert-ArsProtectedToolkitDescriptor $inherit -Root}
Assert-Rejected {Get-ArsProtectedToolkitAncestorObservation (Join-Path $env:LOCALAPPDATA 'unapproved-toolkit')}
Write-Output 'Protected toolkit ACL policy fixtures passed.'
