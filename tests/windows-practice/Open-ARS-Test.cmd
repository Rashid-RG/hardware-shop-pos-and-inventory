@echo off
setlocal
title ARS 1.1.19 - Windows Sandbox only
echo ARS 1.1.19 - PRACTICE ONLY
echo This check does not install or change any Windows features.
if not exist "%SystemRoot%\System32\WindowsSandbox.exe" (
 echo STOP - Windows Sandbox was not found. Leave the installed ARS unchanged.
 pause
 exit /b 1
)
set "PRACTICE_PATH=%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command ^
 "$ErrorActionPreference='Stop'; try {" ^
 "$dir=[IO.Path]::GetFullPath((Join-Path $env:PRACTICE_PATH 'Kit')); if($dir -notmatch '^[A-Za-z]:\\' -or $dir.Length -gt 210){throw 'Extract to a short local folder.'};" ^
 "for($d=Get-Item -LiteralPath $dir; $d; $d=$d.Parent){if($d.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Use a local folder outside cloud sync.'}};" ^
 "$files=@(Get-ChildItem -Force -LiteralPath $dir); if($files.Count -ne 1 -or $files[0].Name -ne 'practice.zip' -or ($files[0].Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Use the original extracted Kit folder only.'};" ^
 "if((Get-FileHash -Algorithm SHA256 -LiteralPath $files[0].FullName).Hash -ne 'PAYLOAD_HASH'){throw 'Test file could not be verified.'};" ^
 "if((Get-FileHash -LiteralPath (Join-Path $env:PRACTICE_PATH 'Offline.xml')).Hash -ne 'CONFIG_HASH'){throw 'Check the offline configuration.'};" ^
 "$cfg=[xml](Get-Content -Raw -LiteralPath (Join-Path $env:PRACTICE_PATH 'Offline.xml')); $cfg.Configuration.MappedFolders.MappedFolder.HostFolder=$dir;" ^
 "$out=Join-Path $env:TEMP ('ARS-Practice-'+[guid]::NewGuid().ToString('N')+'.wsb'); $cfg.Save($out);" ^
 "Write-Host 'Opening Windows Sandbox. Wait for the PRACTICE ONLY window inside it.'; Start-Process -FilePath (Join-Path $env:WINDIR 'System32\WindowsSandbox.exe') -ArgumentList ([char]34+$out+[char]34);" ^
 "} catch {Write-Host ('STOP - '+$_.Exception.Message); exit 1}"
if errorlevel 1 pause
