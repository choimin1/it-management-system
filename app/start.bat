@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 goto :badversion
node -e "if(Number(process.versions.node.split('.')[0])<24)process.exit(1)"
if errorlevel 1 goto :badversion
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:3000"
node server.mjs
pause
exit /b
:badversion
echo Node.js 24 or newer is required. Install from https://nodejs.org/en/download
node -v 2>nul
pause
exit /b 1
