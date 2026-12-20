# One-time import by the owner. No client values in arguments, logs or output.
param([Parameter(Mandatory=$true)][ValidateSet('Import','Check','Stage')][string]$Action,[string]$StageName)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$state=Join-Path $env:LOCALAPPDATA 'RS Nextward\ARS Distributor'
$folder=Join-Path $state 'drive-oauth'
$file=Join-Path $folder 'desktop.dpapi'
$acl=Join-Path $PSScriptRoot 'windows-cloud-credential-acl.ps1'
$purpose=[Text.Encoding]::UTF8.GetBytes('RS Nextward Drive Desktop v1')
function Assert-DesktopClient($client) {
 if ($client.client_id -isnot [string] -or $client.client_id -cnotmatch '\A[0-9]{1,24}-[A-Za-z0-9_-]{8,150}\.apps\.googleusercontent\.com\z' -or
     $client.client_secret -isnot [string] -or $client.client_secret -cnotmatch '\A[A-Za-z0-9_-]{16,200}\z') {throw 'Invalid Google Desktop client.'}
}
if ($Action -eq 'Import') {
 Add-Type -AssemblyName System.Windows.Forms
 $dialog=New-Object System.Windows.Forms.OpenFileDialog
 $dialog.Filter='Google Desktop app (*.json)|*.json'
 $dialog.Title='Select the RS Nextward Google Desktop app JSON'
 try {
  if ($dialog.ShowDialog() -ne 'OK') {return}
  $inputFile=Get-Item -LiteralPath $dialog.FileName -Force
  if ($inputFile.Length -gt 16384 -or ($inputFile.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Invalid file.'}
  try {$doc=[IO.File]::ReadAllText($inputFile.FullName) | ConvertFrom-Json} catch {throw 'Invalid Google JSON.'}
 } finally {$dialog.Dispose()}
 $client=$doc.installed
 Assert-DesktopClient $client
 if ($doc.web -or $client.project_id -cnotmatch '\A[a-z][a-z0-9-]{4,29}\z' -or $client.token_uri -cne 'https://oauth2.googleapis.com/token') {throw 'Use a Google Desktop app download.'}
 if ((Read-Host "Google project $($client.project_id). Type IMPORT to register on this Windows account") -cne 'IMPORT') {return}
 $mode=if (Test-Path -LiteralPath $folder) {'Verify'} else {'Create'}
 & $acl -Store OAuth -Mode $mode
 if (@(Get-ChildItem -LiteralPath $folder -Force).Count) {throw 'Existing client retained. No replacement performed.'}
 $data=[Text.Encoding]::UTF8.GetBytes((@{client_id=$client.client_id;client_secret=$client.client_secret}|ConvertTo-Json -Compress))
 $sealed=[Security.Cryptography.ProtectedData]::Protect($data,$purpose,'CurrentUser')
 $out=[IO.File]::Open($file,'CreateNew','Write','None')
 try {$out.Write($sealed,0,$sealed.Length);$out.Flush($true)} finally {$out.Dispose()}
}
& $acl -Store OAuth -Mode Verify
if ((Get-Item -LiteralPath $file -Force).Length -gt 16384) {throw 'Invalid client record.'}
try {
 $raw=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($file),$purpose,'CurrentUser')
 $saved=[Text.Encoding]::UTF8.GetString($raw) | ConvertFrom-Json
 Assert-DesktopClient $saved
} catch {throw 'Cannot read the protected desktop client.'}
if ($Action -eq 'Import') {Write-Output 'Desktop client registered. Connect Google Drive in Backup & Recovery.'}
if ($Action -eq 'Stage') {
 if ($StageName -cnotmatch '\A\.ars-drive-setup-[A-Za-z0-9]{6}\z') {throw 'Unexpected setup folder.'}
 & $acl -Store Drive -Mode Verify
 $target=Join-Path (Join-Path $state 'cloud-credentials') $StageName
 if (-not (Test-Path -LiteralPath $target -PathType Container)) {throw 'Missing setup folder.'}
 $bytes=[Text.Encoding]::ASCII.GetBytes("[ars-drive]`ntype = drive`nclient_id = $($saved.client_id)`nclient_secret = $($saved.client_secret)`n")
 $out=[IO.File]::Open((Join-Path $target 'rclone.conf'),'CreateNew','Write','None')
 try {$out.Write($bytes,0,$bytes.Length)} finally {$out.Dispose()}
}
