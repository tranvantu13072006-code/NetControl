@echo off
setlocal
cd /d "%~dp0"
set "TEMP=%CD%\.local\tmp"
set "TMP=%TEMP%"
if not exist "%TEMP%" mkdir "%TEMP%"
where node >nul 2>&1 || (echo Can Node.js 24.5 tro len. & exit /b 1)
where npm >nul 2>&1 || (echo Can npm tu bo cai Node.js. & exit /b 1)
node tools\release.mjs preflight || exit /b 1
call npm ci --cache "%CD%\.local\npm-cache" --no-audit --no-fund || exit /b 1
node tools\release.mjs setup
exit /b %errorlevel%
