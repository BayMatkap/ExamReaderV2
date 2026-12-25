@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0tools\start-agy-tunnel.ps1" %*
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
