@echo off
rem Csay editor: opens a local web editor for .csay files.
rem   editor.bat              open editor (no file is created automatically)
rem   editor.bat MyProgram.csay    edit another file
rem The editor runs in the background until the last editor tab closes.
setlocal
chcp 65001 >nul
set "CSAY_HOME=%~dp0"

if exist "%CSAY_HOME%bin\csay-editor.cmd" "%CSAY_HOME%bin\csay-editor.cmd" %*

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js not found. Please install Node.js 22.6 or later.
    if not defined CSAY_NO_PAUSE pause
    exit /b 1
)

for /f "tokens=1,2 delims=." %%a in ('node --version') do (
    if "%%a"=="v22" if %%b LSS 18 set "NODE_OPTIONS=--experimental-strip-types %NODE_OPTIONS%"
    if "%%a"=="v23" if %%b LSS 6 set "NODE_OPTIONS=--experimental-strip-types %NODE_OPTIONS%"
)

node "%CSAY_HOME%tools\editor.mjs" %*
set "result=%errorlevel%"
if not "%result%"=="0" if not defined CSAY_NO_PAUSE pause
exit /b %result%
