@echo off
setlocal
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo Run npm ci and npm run build first.
  pause
  exit /b 1
)
node --env-file-if-exists=.env server/index.mjs --open
if errorlevel 1 pause
