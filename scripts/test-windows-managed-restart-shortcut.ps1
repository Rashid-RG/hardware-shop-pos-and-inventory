# Native COM/NTFS integration in a disposable fixture, not the real desktop.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-managed-restart-shortcut.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('ARS Restart Shortcut '+[guid]::NewGuid().ToString('N'))
try {
 $desktop=Join-Path $fixture 'Desktop'
 $project=Join-Path $fixture 'Signed App'
 foreach ($p in @($desktop,(Join-Path $project 'public'),(Join-Path $project 'installer-runtime\desktop-host'))) {[void][IO.Directory]::CreateDirectory($p)}
 $original=Join-Path $desktop 'ARS Distributor.lnk'
 [IO.File]::WriteAllText($original,'original fixture')
 $originalHash=(Get-FileHash -LiteralPath $original).Hash
 foreach ($n in @('Launch-Hardware-POS.vbs','public\ars-desktop.ico','installer-runtime\desktop-host\ARS-Distributors.exe')) {[IO.File]::WriteAllText((Join-Path $project $n),'fixture')}
 $rejected=$false
 try {New-ArsManagedRestartLink $desktop $project {throw 'Scope refused.'}|Out-Null} catch {$rejected=$true}
 if (-not $rejected -or (Test-Path -LiteralPath (Join-Path $desktop 'ARS Distributor (Verified Restart).lnk'))) {throw 'Rejected identity created a shortcut.'}
 $first=New-ArsManagedRestartLink $desktop $project {}
 if (-not $first.created -or -not $first.originalShortcutRetained -or $first.activationAllowed) {throw 'Invalid creation.'}
 $again=New-ArsManagedRestartLink $desktop $project {}
 if ($again.created -or $again.sha256 -cne $first.sha256) {throw 'Matching shortcut was changed.'}
 [IO.File]::WriteAllText($first.path,'different fixture')
 $changed=(Get-FileHash -LiteralPath $first.path).Hash
 $rejected=$false
 try {New-ArsManagedRestartLink $desktop $project {}|Out-Null} catch {$rejected=$true}
 if (-not $rejected -or (Get-FileHash -LiteralPath $first.path).Hash -cne $changed -or (Get-FileHash -LiteralPath $original).Hash -cne $originalHash) {throw 'Existing shortcut was not protected.'}
 Write-Host 'Managed restart shortcut identity, creation, reuse and collision verified.'
} finally {if (Test-Path -LiteralPath $fixture) {Remove-Item -LiteralPath $fixture -Recurse -Force}}
