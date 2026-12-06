# Native launcher smoke test on a disposable Windows runner.
# Exercise the exact registered shortcut command using an inert STA probe,
# never the installed application, database or maintenance operations.
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {throw 'Disposable Windows runner required.'}
$fixture=Join-Path $env:RUNNER_TEMP ('ARS Maintenance Shortcut '+[guid]::NewGuid().ToString('N'))
$project=Join-Path $fixture 'Application Files'
$scripts=Join-Path $project 'scripts'
$child=$null;$shell=$null;$link=$null
try {
 [void][IO.Directory]::CreateDirectory($scripts)
 $launcher=Join-Path $project 'Maintenance-ARS-Distributor.vbs'
 Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'Maintenance-ARS-Distributor.vbs') -Destination $launcher
 $probe=Join-Path $scripts 'windows-maintenance-center.ps1'
 [IO.File]::WriteAllText($probe,@'
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne [Threading.ApartmentState]::STA) {exit 11}
if ((Get-Location).Path -ine $root) {exit 12}
[IO.File]::WriteAllText((Join-Path $root 'launch-receipt.txt'),'STA|working-directory-matched')
exit 0
'@)
 $target=Join-Path $env:WINDIR 'System32\wscript.exe'
 $shortcut=Join-Path $fixture 'RS Nextward Maintenance Center.lnk'
 $shell=New-Object -ComObject WScript.Shell
 $link=$shell.CreateShortcut($shortcut)
 $link.TargetPath=$target
 $link.Arguments='"'+$launcher+'"'
 $link.WorkingDirectory=$project
 $link.Save()
 [void][Runtime.InteropServices.Marshal]::ReleaseComObject($link);$link=$null
 $link=$shell.CreateShortcut($shortcut)
 if ($link.TargetPath -ine $target -or $link.Arguments -cne ('"'+$launcher+'"') -or $link.WorkingDirectory -ine $project) {throw 'Shortcut round-trip identity mismatch.'}
 # Execute the exact saved shortcut target/arguments; do not depend on an
 # Explorer desktop being present on the hosted CI runner.
 $info=New-Object Diagnostics.ProcessStartInfo
 $info.FileName=$link.TargetPath
 $info.Arguments=$link.Arguments
 $info.WorkingDirectory=$link.WorkingDirectory
 $info.UseShellExecute=$false
 $child=[Diagnostics.Process]::Start($info)
 if (-not $child) {throw 'Maintenance launcher did not start.'}
 if (-not $child.WaitForExit(30000)) {throw 'Maintenance launcher timed out.'}
 if ($child.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $project 'launch-receipt.txt') -PathType Leaf) -or [IO.File]::ReadAllText((Join-Path $project 'launch-receipt.txt')) -cne 'STA|working-directory-matched') {throw 'Maintenance launcher did not reach its STA entry.'}
 Write-Host 'Native Maintenance shortcut command successfully launched its isolated STA entry.'
} finally {
 if ($child) {if (-not $child.HasExited) {$child.Kill();$child.WaitForExit()};$child.Dispose()}
 if ($link) {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($link)}
 if ($shell) {[void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)}
 if (Test-Path -LiteralPath $fixture) {Remove-Item -LiteralPath $fixture -Recurse -Force}
}
