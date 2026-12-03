# Owner-approved feed configuration only. No update activation or database access.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$title='RS Nextward | Connect ARS Update Center'
try {
 . (Join-Path $PSScriptRoot 'windows-setup-destination.ps1')
 $state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
 Assert-ArsPlainPath $state
 Assert-ArsPlainPath (Join-Path $state 'release-signing-public.pem')
 $node=Resolve-ArsPlainNodeExecutable
 $script=Join-Path $PSScriptRoot 'provision-windows-update-feed.mjs'
 if ([Windows.Forms.MessageBox]::Show('Verify the complete signed Windows 1.0.3 publication and connect this existing installation to the official feed? No database or application files will be changed. Live activation remains locked.',$title,'OKCancel','Question') -ne 'OK') {return}
 Write-Host 'Downloading and verifying the signed update archive (approximately 34 MB)...'
 $raw=@(& $node $script '1.0.3' '530fee6c42c7a669b59b2c950bf2a1ee6f00e9ae' 'PROVISION VERIFIED WINDOWS FEED' '--windows-only')
 if ($LASTEXITCODE -ne 0) {throw 'Online verification failed. See console details. Do not modify the installed trust key.'}
 $result=($raw -join [Environment]::NewLine)|ConvertFrom-Json
 if ($result.configured -ne $true -or $result.version -cne '1.0.3' -or $result.commit -cne '530fee6c42c7a669b59b2c950bf2a1ee6f00e9ae' -or $result.activationAllowed -ne $false) {throw 'Unexpected verification receipt.'}
 [void][Windows.Forms.MessageBox]::Show('Online signature and archive verified. Update Center connected. Open the installed Maintenance Center and check for updates. Live activation remains locked.',$title,'OK','Information')
} catch {
 [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,$title,'OK','Error')
 exit 1
}
