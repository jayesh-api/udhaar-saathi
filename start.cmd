@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing, this happens only once...
  set PUPPETEER_SKIP_DOWNLOAD=true
  call npm install
)
node server.js --open
pause
