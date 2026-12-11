@echo off
setlocal EnableDelayedExpansion
title Lumus Windows Installer

echo ============================================
echo   Lumus - On-Premises Windows Installer
echo ============================================
echo.

cd /d "%~dp0..\.."
set "APP_DIR=%CD%"

:: 1. Check Node.js 24+; auto-install via winget if missing/outdated
set "NEED_NODE=0"
where node >nul 2>nul
if errorlevel 1 (
  set "NEED_NODE=1"
) else (
  for /f "tokens=1 delims=." %%v in ('node -v') do set "NODE_MAJOR=%%v"
  set "NODE_MAJOR=!NODE_MAJOR:v=!"
  if !NODE_MAJOR! LSS 24 set "NEED_NODE=1"
)

if "!NEED_NODE!"=="1" (
  echo [1/5] Node.js 24+ not found. Installing via winget...
  where winget >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] winget not available. Please install Node.js 24+ from https://nodejs.org/ and re-run.
    pause
    exit /b 1
  )
  winget install -e --id OpenJS.NodeJS --accept-source-agreements --accept-package-agreements
  set "PATH=%ProgramFiles%\nodejs;%PATH%"
  where node >nul 2>nul
  if errorlevel 1 (
    echo [INFO] Node.js installed. Please close this window and double-click install-lumus.bat again.
    pause
    exit /b 0
  )
) else (
  echo [1/5] Node.js 24+ detected.
)

:: 2. Install production dependencies
echo [2/5] Installing Lumus runtime dependencies...
call npm ci --omit=dev
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)

:: 3. Create encrypted .env config if missing
if not exist "%APP_DIR%\.env" (
  echo [3/5] Generating encrypted .env configuration...
  for /f %%k in ('node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"') do set "MASTER_KEY=%%k"
  (
    echo NODE_ENV=production
    echo PORT=4173
    echo ALLOW_HOST_FOLDERS=true
    echo LUMUS_MASTER_KEY=!MASTER_KEY!
    echo DEFAULT_LLM_PROVIDER=gemini
    echo DEFAULT_LLM_MODEL=gemini-2.5-flash
    echo DEFAULT_LLM_API_KEY=
    echo GOOGLE_CLIENT_ID=
    echo GOOGLE_CLIENT_SECRET=
  ) > "%APP_DIR%\.env"
) else (
  echo [3/5] Existing .env found, keeping it.
)

:: 4. Desktop & Startup shortcuts
echo [4/5] Creating Desktop shortcut...
powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\Lumus.lnk'); $s.TargetPath='%APP_DIR%\installers\windows\start-lumus.bat'; $s.WorkingDirectory='%APP_DIR%'; $s.Save()"

echo [5/5] Adding Windows Startup shortcut...
powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Lumus.lnk'); $s.TargetPath='%APP_DIR%\installers\windows\start-lumus.bat'; $s.WorkingDirectory='%APP_DIR%'; $s.Save()"

echo.
echo ============================================
echo   Lumus installed successfully!
echo   Launching Lumus now...
echo ============================================
call "%APP_DIR%\installers\windows\start-lumus.bat"
