@echo off
setlocal
cd /d "%~dp0app" || exit /b 1
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_USE_ENV_PROXY="
node.exe tests\dell-112-wake-lab.mjs
pause
