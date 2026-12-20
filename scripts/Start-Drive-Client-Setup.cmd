@echo off
setlocal
echo RS Nextward ERP - owner setup for Google Drive on this Windows account
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -File "%~dp0windows-drive-oauth.ps1" -Action Import
if errorlevel 1 echo Setup stopped. Keep existing credentials and contact support.
pause
