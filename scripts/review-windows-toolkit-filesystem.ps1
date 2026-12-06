# Trusted read-only NTFS observation; no candidate execution.
param([Parameter(Mandatory=$true)][string]$Root,[switch]$ProtectedStore)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
. (Join-Path $PSScriptRoot 'windows-toolkit-protected-store.ps1')
if ($Root -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($Root).TrimEnd('\') -ine $Root) {throw 'Canonical local toolkit directory required.'}
Assert-ArsPlainPath $Root
if (-not (Get-Item -LiteralPath $Root -Force).PSIsContainer) {throw 'Toolkit directory required.'}
$drive=New-Object IO.DriveInfo([IO.Path]::GetPathRoot($Root))
if ($drive.DriveType -ne [IO.DriveType]::Fixed -or $drive.DriveFormat -cne 'NTFS') {throw 'Local NTFS toolkit storage required.'}
# Win32 supports directory streams, unlike PowerShell 5.1 -Stream.
if (-not ('ArsToolkitStreamAudit' -as [type])) {
 Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class ArsToolkitStreamAudit {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 private struct StreamData {
  public long Size;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst=296)] public string Name;
 }
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
 private static extern IntPtr FindFirstStreamW(string path, int level, out StreamData data, int flags);
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
 [return: MarshalAs(UnmanagedType.Bool)]
 private static extern bool FindNextStreamW(IntPtr handle, out StreamData data);
 [DllImport("kernel32.dll", SetLastError=true)]
 [return: MarshalAs(UnmanagedType.Bool)]
 private static extern bool FindClose(IntPtr handle);
 public static void AssertUnnamedOnly(string path, bool directory) {
  StreamData data;
  IntPtr h=FindFirstStreamW(path,0,out data,0);
  if(h==new IntPtr(-1)) {
   int error=Marshal.GetLastWin32Error();
   if(directory && error==38) return;
   throw new Win32Exception(error,"Toolkit stream enumeration failed");
  }
  try {
   int count=0;
   do {
    if(++count>1 || data.Name!="::$DATA")
     throw new InvalidOperationException("Unexpected alternate toolkit data stream");
    if(!FindNextStreamW(h,out data)) {
     int error=Marshal.GetLastWin32Error();
     if(error!=38) throw new Win32Exception(error,"Toolkit stream enumeration failed");
     break;
    }
   } while(true);
  } finally { FindClose(h); }
 }
}
'@
}
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$trusted=@($sid,'S-1-5-18','S-1-5-32-544')
# Write data, append, EA, delete-child, attributes, delete, WRITE_DAC,
# WRITE_OWNER and generic write/all. Same-user isolation is not claimed.
$writeMask=[long]0x500D0156
$sections=[Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Group -bor [Security.AccessControl.AccessControlSections]::Access
$ancestorDigest=$null
if ($ProtectedStore) {$ancestorDigest=Get-ArsProtectedToolkitAncestorObservation $Root}
$records=New-Object 'System.Collections.Generic.List[string]'
$queue=New-Object 'System.Collections.Generic.Queue[string]'
$queue.Enqueue($Root)
while ($queue.Count) {
 $path=$queue.Dequeue()
 $item=Get-Item -LiteralPath $path -Force
 if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Linked toolkit inventory.'}
 $relative=if ($path -ieq $Root) {'.'} else {$path.Substring($Root.Length+1).Replace('\','/')}
 if ($relative -match '[\r\n\t]' -or $records.Count -ge 200001) {throw 'Invalid or excessive native toolkit inventory.'}
 $acl=Get-Acl -LiteralPath $path
 if ($ProtectedStore) {
  if ($path -ieq $Root) {Assert-ArsProtectedToolkitDescriptor $acl -Root} else {Assert-ArsProtectedToolkitDescriptor $acl}
 }
 if (-not $ProtectedStore -and $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -cnotin $trusted) {throw 'Unexpected toolkit owner.'}
 if ($path -ieq $Root -and -not $acl.AreAccessRulesProtected) {throw 'Toolkit root must have an explicit protected ACL.'}
 $raw=New-Object Security.AccessControl.RawSecurityDescriptor($acl.GetSecurityDescriptorBinaryForm(),0)
 if ($null -eq $raw.DiscretionaryAcl) {throw 'Unrestricted toolkit ACL.'}
 if (-not $ProtectedStore) {foreach ($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
  if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and $rule.IdentityReference.Value -cnotin $trusted -and (([long]$rule.FileSystemRights -band $writeMask) -ne 0)) {throw 'Untrusted principal has toolkit write access.'}
 }}
 [ArsToolkitStreamAudit]::AssertUnnamedOnly($path,[bool]$item.PSIsContainer)
 $size=if ($item.PSIsContainer) {0} else {$item.Length}
 $sddl=$acl.GetSecurityDescriptorSddlForm($sections)
 $records.Add((@($relative,[int]$item.PSIsContainer,$size,$item.LastWriteTimeUtc.Ticks,$sddl) -join [char]9))
 if ($item.PSIsContainer) {
  foreach ($child in Get-ChildItem -LiteralPath $path -Force) {
   if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Linked toolkit inventory.'}
   $queue.Enqueue($child.FullName)
   if ($queue.Count -gt 200001) {throw 'Excessive toolkit inventory.'}
  }
 }
}
if ($ProtectedStore -and (Get-ArsProtectedToolkitAncestorObservation $Root) -cne $ancestorDigest) {throw 'Protected toolkit ancestor permissions changed.'}
if ($ProtectedStore) {$records.Add(('protected-ancestors'+[char]9+$ancestorDigest))}
$lines=$records.ToArray()
[Array]::Sort($lines,[StringComparer]::Ordinal)
$sha=[Security.Cryptography.SHA256]::Create()
try {$digest=[BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($lines -join [char]10)))).Replace('-','').ToLowerInvariant()} finally {$sha.Dispose()}
$observation=[ordered]@{schema=1;kind='windows-toolkit-filesystem-observation';root=$Root;entryCount=$lines.Length;metadataDigest=$digest;ntfsObserved=$true;alternateStreamsAbsent=$true;aclReviewed=$true;executionAllowed=$false;activationAllowed=$false}
if ($ProtectedStore) {$observation.entryCount=$lines.Length-1;$observation.kind='windows-protected-toolkit-filesystem-observation';$observation.protectedStoreObserved=$true;$observation.ancestorDigest=$ancestorDigest}
$observation|ConvertTo-Json -Compress
