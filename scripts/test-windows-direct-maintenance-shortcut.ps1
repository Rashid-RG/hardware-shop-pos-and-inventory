# Native filesystem/COM test; no installed POS, database or real shortcuts.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows-direct-maintenance-shortcut.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('ARS Direct Shortcut '+[guid]::NewGuid().ToString('N'))
try {
 $programs=Join-Path $fixture 'Programs'
 $project=Join-Path $fixture 'App Files'
 foreach ($p in @($programs,(Join-Path $project 'scripts'),(Join-Path $project 'public'))) {[void][IO.Directory]::CreateDirectory($p)}
 $original=Join-Path $programs 'RS Nextward Maintenance Center.lnk'
 [IO.File]::WriteAllText($original,'retained original shortcut fixture')
 $oldHash=(Get-FileHash -LiteralPath $original).Hash
 $entry=Join-Path $project 'scripts\windows-maintenance-center.ps1'
 $icon=Join-Path $project 'public\ars-desktop.ico'
 [IO.File]::WriteAllText($entry,'exit 0')
 [IO.File]::WriteAllText($icon,'fixture')
 $target=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
 $first=New-ArsDirectMaintenanceLink $programs $project $target $entry $icon {}
 if (-not $first.created -or -not $first.originalShortcutRetained -or $first.activationAllowed) {throw 'Invalid first creation.'}
 $again=New-ArsDirectMaintenanceLink $programs $project $target $entry $icon {}
 if ($again.created -or $again.sha256 -cne $first.sha256) {throw 'Existing matching shortcut was replaced.'}
 [IO.File]::WriteAllText($first.path,'changed')
 $changed=(Get-FileHash -LiteralPath $first.path).Hash
 $rejected=$false
 try {New-ArsDirectMaintenanceLink $programs $project $target $entry $icon {}|Out-Null} catch {$rejected=$true}
 if (-not $rejected -or (Get-FileHash -LiteralPath $first.path).Hash -cne $changed -or (Get-FileHash -LiteralPath $original).Hash -cne $oldHash) {throw 'Existing shortcut was not protected.'}
 Write-Host 'Direct Maintenance shortcut creation, reuse and collision protection verified.'
} finally {if (Test-Path -LiteralPath $fixture) {Remove-Item -LiteralPath $fixture -Recurse -Force}}
