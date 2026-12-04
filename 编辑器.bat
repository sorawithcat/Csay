@echo off
rem Csay editor: opens a local web editor for .csay files.
rem   editor.bat              open editor (no file is created automatically)
rem   editor.bat MyProgram.csay    edit another file
rem Close this window to quit the editor.
setlocal
chcp 65001 >nul
set "CSAY_HOME=%~dp0"

if exist "%CSAY_HOME%bin\csay-editor.cmd" "%CSAY_HOME%bin\csay-editor.cmd" %*

for /f "tokens=1,2 delims=." %%a in ('node --version') do (
    if "%%a"=="v22" if %%b LSS 18 set "NODE_OPTIONS=--experimental-strip-types %NODE_OPTIONS%"
    if "%%a"=="v23" if %%b LSS 6 set "NODE_OPTIONS=--experimental-strip-types %NODE_OPTIONS%"
)

if "%~1"=="" (
    node "%CSAY_HOME%tools\editor.mjs"
) else (
    node "%CSAY_HOME%tools\editor.mjs" %*
)

echo.
echo Editor closed.
if not defined CSAY_NO_PAUSE pause
