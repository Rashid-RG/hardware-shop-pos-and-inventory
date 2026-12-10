# Real native stderr regression on Windows PowerShell 5.1. No Docker or DB.
$ErrorActionPreference='Stop'
if ($PSVersionTable.PSVersion.Major -ne 5) {throw 'Windows PowerShell 5.1 regression required.'}
. (Join-Path $PSScriptRoot 'windows-compatibility-images.ps1')
$exe=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
function New-Encoded([string]$Source) {
 [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Source))
}
$good=New-Encoded '[Console]::Error.WriteLine("npm warn diagnostic"); [Console]::WriteLine("ARS_NATIVE_OK"); exit 0'
$bad=New-Encoded '[Console]::Error.WriteLine("native failure"); [Console]::WriteLine("ARS_NATIVE_OK"); exit 7'
$output=@(Invoke-ArsCompatibilityNative $exe @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$good))
if ($output.Count -ne 1 -or $output[0] -cne 'ARS_NATIVE_OK') {throw 'Native success with stderr was not preserved.'}
$blocked=$false
try { $null=Invoke-ArsCompatibilityNative $exe @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$bad) }
catch {if ($_.Exception.Message -notlike '*exit 7*') {throw}; $blocked=$true}
if (-not $blocked) {throw 'Nonzero native exit was accepted.'}
if ($ErrorActionPreference -ne 'Stop') {throw 'Strict caller error handling changed.'}
Write-Host 'Windows native stderr and exit-code regression passed.'
