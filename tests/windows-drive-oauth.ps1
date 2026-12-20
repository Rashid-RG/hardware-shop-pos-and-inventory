$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetTempPath()) ('ars-drive-test-'+[guid]::NewGuid().ToString('N'))
$old=$env:LOCALAPPDATA
# Elevated Windows runners may assign Administrators as the default owner.
# Set only the owner of new synthetic fixtures, keeping inherited ACLs intact.
function Set-FixtureOwner([string]$Path) {
 $item=Get-Item -LiteralPath $Path -Force
 if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Unexpected redirected fixture.'}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $security=$item.GetAccessControl([Security.AccessControl.AccessControlSections]::Owner)
 if ($security.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) {
  $security.SetOwner($sid)
  $item.SetAccessControl($security)
 }
}
try {
 $env:LOCALAPPDATA=$root
 $state=Join-Path $root 'RS Nextward\ARS Distributor'
 [void][IO.Directory]::CreateDirectory($state)
 $scripts=Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts'
 $acl=Join-Path $scripts 'windows-cloud-credential-acl.ps1'
 $tool=Join-Path $scripts 'windows-drive-oauth.ps1'
 & $acl -Mode Create -Store OAuth
 & $acl -Mode Create -Store Drive
 $stage='.ars-drive-setup-aBc123'
 $dir=Join-Path (Join-Path $state 'cloud-credentials') $stage
 [void][IO.Directory]::CreateDirectory($dir)
 Set-FixtureOwner $dir
 Add-Type -AssemblyName System.Security
 $data=[Text.Encoding]::UTF8.GetBytes('{"client_id":"123456789-testonly.apps.googleusercontent.com","client_secret":"dummy_for_unit_test_only"}')
 $entropy=[Text.Encoding]::UTF8.GetBytes('RS Nextward Drive Desktop v1')
 $sealed=[Security.Cryptography.ProtectedData]::Protect($data,$entropy,'CurrentUser')
 [IO.File]::WriteAllBytes((Join-Path $state 'drive-oauth\desktop.dpapi'),$sealed)
 Set-FixtureOwner (Join-Path $state 'drive-oauth\desktop.dpapi')
 & $tool -Action Check
 & $tool -Action Stage -StageName $stage
 $path=Join-Path $dir 'rclone.conf'
 if ([IO.File]::ReadAllText($path) -cne "[ars-drive]`ntype = drive`nclient_id = 123456789-testonly.apps.googleusercontent.com`nclient_secret = dummy_for_unit_test_only`n") {throw 'Stage mismatch.'}
 Set-FixtureOwner $path
 & $acl -Mode Verify -Store Drive
 foreach ($bad in @($stage,'..')) {
  $rejected=$false
  try {& $tool -Action Stage -StageName $bad} catch {$rejected=$true}
  if (-not $rejected) {throw 'Stage unexpectedly accepted.'}
 }
} finally {
 $env:LOCALAPPDATA=$old
 if (Test-Path -LiteralPath $root) {Remove-Item -LiteralPath $root -Recurse -Force}
}
