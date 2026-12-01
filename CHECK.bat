@echo off
setlocal
cd /d "%~dp0"
set "TEMP=%CD%\.local\tmp"
set "TMP=%TEMP%"
if not exist "%TEMP%" mkdir "%TEMP%"
node tools\release.mjs check %*
exit /b %errorlevel%
