@echo off
setlocal EnableExtensions DisableDelayedExpansion
title ARS Dell TEST - Protected owner review
set "ARSCASE=%~dp0"
cd /d "%SystemRoot%\System32" || goto failed
for /f "tokens=1 delims==" %%V in ('set NODE_ 2^>nul') do set "%%V="
set "OPENSSL_CONF="
set "SSLKEYLOGFILE="
if not exist "%ProgramFiles%\nodejs\node.exe" goto failed
if not exist "%ARSCASE%incident.mjs" goto failed
if not exist "%ARSCASE%start.mjs" goto failed
if not exist "%ARSCASE%verify.mjs" goto failed
if not exist "%ARSCASE%owner.mjs" goto failed
if not exist "%ARSCASE%Review.ps1" goto failed
"%ProgramFiles%\nodejs\node.exe" "%ARSCASE%start.mjs"
goto done
:failed
echo STOP - Check Node.js and Extract All to a new folder.
:done
echo Keep the records and backups. If blocked, share only the STOP code.
pause
endlocal
