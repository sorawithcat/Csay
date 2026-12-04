@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0tools\unity-setup.ps1" %*
set "result=%errorlevel%"
if "%~1"=="" pause
exit /b %result%
