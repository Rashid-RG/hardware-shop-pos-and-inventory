@echo off
setlocal
cd /d "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0scripts\connect-ars-update-v103.ps1"
if errorlevel 1 (
 pause
 exit /b 1
)
