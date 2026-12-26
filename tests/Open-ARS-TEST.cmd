@echo off
setlocal EnableExtensions DisableDelayedExpansion
title ARS 1.1.3 - Disposable TEST preview
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_EXTRA_CA_CERTS="
set "NODE_USE_ENV_PROXY="
if not exist "%~dp0app\tests\dell-113-preview.mjs" goto missing
cd /d "%SystemRoot%\System32" || goto stop
if not exist "%ProgramFiles%\nodejs\node.exe" goto node
"%ProgramFiles%\nodejs\node.exe" "%~dp0app\tests\dell-113-preview.mjs"
if errorlevel 1 goto stop
exit /b 0
:missing
echo Extract the entire folder first.
goto stop
:node
echo Node.js for Windows was not found in Program Files.
:stop
echo Keep Docker Desktop running and close the original ERP before previewing.
pause
exit /b 1
