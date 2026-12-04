@echo off
setlocal
chcp 65001 >nul
if not "%~1"=="" goto cli

powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0tools\csay-setup-ui.ps1" -Mode Unity
set "result=%errorlevel%"
if not "%result%"=="0" (
    echo Could not open the Unity setup window. Pass a Unity project path to use the command line.
    if not defined CSAY_NO_PAUSE pause
)
exit /b %result%

:cli
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0tools\unity-setup.ps1" %*
exit /b %errorlevel%
