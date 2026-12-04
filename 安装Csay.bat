@echo off
setlocal
chcp 65001 >nul
if not "%~1"=="" goto cli

powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0tools\csay-setup-ui.ps1" -Mode Install
set "result=%errorlevel%"
if not "%result%"=="0" (
    echo Could not open the setup window. Run this script with -Prefix to use the command line.
    if not defined CSAY_NO_PAUSE pause
)
exit /b %result%

:cli
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "result=%errorlevel%"
if not "%result%"=="0" (
    echo.
    echo Installation failed. See the error above.
) else (
    echo.
    echo Installed. Open a new terminal and run: csay your-program.csay
)
exit /b %result%
