@echo off
setlocal
cd /d "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0scripts\publish-windows-update-v103-wizard.ps1"
if errorlevel 1 (
 echo Publication did not complete. Review the error above.
 pause
 exit /b 1
)
