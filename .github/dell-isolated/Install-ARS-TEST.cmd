@echo off
setlocal
title ARS Isolated TEST 1.1.11 - Setup
echo Dell TEST only. Keep original ARS closed and Docker running.
echo Fictional practice data only. No administrator rights required.
cd /d "%SystemRoot%"
if not exist "%~dp0Program.zip" (
 echo STOP Extract all files together first.
 pause
 exit /b 1
)
py -3 -I -B "%~dp0Install.py"
if errorlevel 1 (
 echo STOP Setup or launch did not finish. Share only CHECK, RESULT or STOP lines.
 pause
)
endlocal
