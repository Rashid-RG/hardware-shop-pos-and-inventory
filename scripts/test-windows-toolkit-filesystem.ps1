# Disposable real Windows NTFS test; no installed state or release key.
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetTempPath()) ('ars-toolkit-native-'+[guid]::NewGuid().ToString('N'))
$review=Join-Path $PSScriptRoot 'review-windows-toolkit-filesystem.ps1'
[void][IO.Directory]::CreateDirectory($root)
try {
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=Get-Acl -LiteralPath $root
 $acl.SetAccessRuleProtection($true,$false)
 foreach ($principal in @($sid,(New-Object Security.Principal.SecurityIdentifier('S-1-5-18')))) {
  $rule=New-Object Security.AccessControl.FileSystemAccessRule($principal,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
 }
 Set-Acl -LiteralPath $root -AclObject $acl
 $child=Join-Path $root 'child'
 [void][IO.Directory]::CreateDirectory($child)
 $file=Join-Path $child 'worker.mjs'
 [IO.File]::WriteAllText($file,'synthetic never executed')
 $first=(& $review -Root $root)|ConvertFrom-Json
 if ($first.entryCount -ne 3 -or $first.alternateStreamsAbsent -ne $true -or $first.aclReviewed -ne $true -or $first.executionAllowed -ne $false) {throw 'Native clean tree review failed.'}
 function Assert-Rejected([string]$Expected) {
  $rejected=$false
  try {$null=& $review -Root $root} catch {
   if ($_.Exception.Message -notmatch $Expected) {throw}
   $rejected=$true
  }
  if (-not $rejected) {throw 'Unsafe native toolkit tree was accepted.'}
 }
 Set-Content -LiteralPath $file -Stream 'ars-hidden-fixture' -Value 'synthetic'
 Assert-Rejected 'alternate toolkit data stream'
 Remove-Item -LiteralPath $file -Stream 'ars-hidden-fixture'
 $clean=Get-Acl -LiteralPath $file
 $unsafe=Get-Acl -LiteralPath $file
 $everyone=New-Object Security.Principal.SecurityIdentifier('S-1-1-0')
 $unsafe.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($everyone,'Write','Allow')))
 Set-Acl -LiteralPath $file -AclObject $unsafe
 Assert-Rejected 'Untrusted principal'
 Set-Acl -LiteralPath $file -AclObject $clean
 $again=(& $review -Root $root)|ConvertFrom-Json
 if ($again.entryCount -ne 3 -or $again.executionAllowed -ne $false) {throw 'Clean native review after fixture restoration failed.'}
 Write-Output 'Native toolkit NTFS audit: clean tree, hidden stream and unsafe write ACL checks passed.'
} finally {Remove-Item -LiteralPath $root -Recurse -Force}
