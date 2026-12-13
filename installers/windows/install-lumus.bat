@echo off
setlocal EnableDelayedExpansion
title Lumus Windows Installer

echo ============================================
echo   Lumus - On-Premises Windows Installer
echo ============================================
echo.

cd /d "%~dp0..\.."
set "APP_DIR=%CD%"
set "ICON_PATH=%APP_DIR%\installers\windows\lumus.ico"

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
  echo [1/6] Node.js 24+ not found. Installing via winget...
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
  echo [1/6] Node.js 24+ detected.
)

:: 2. Install production dependencies
echo [2/6] Installing Lumus runtime dependencies...
call npm ci --omit=dev
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)

:: 3. Create encrypted .env config if missing
if not exist "%APP_DIR%\.env" (
  echo [3/6] Generating encrypted .env configuration...
  for /f %%k in ('node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"') do set "MASTER_KEY=%%k"
  (
    echo NODE_ENV=production
    echo PORT=4173
    echo ALLOW_HOST_FOLDERS=true
    echo LUMUS_MASTER_KEY=!MASTER_KEY!
    echo LUMUS_PROXY_URL=
    echo LUMUS_LICENSE_KEY=
    echo DEFAULT_LLM_PROVIDER=gemini
    echo DEFAULT_LLM_MODEL=gemini-2.5-flash
    echo DEFAULT_LLM_API_KEY=
    echo GOOGLE_CLIENT_ID=
    echo GOOGLE_CLIENT_SECRET=
  ) > "%APP_DIR%\.env"
) else (
  echo [3/6] Existing .env found, keeping it.
)

:: 4. Branded Desktop shortcut (with Lumus icon)
echo [4/6] Creating Lumus Desktop icon...
powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\Lumus.lnk'); $s.TargetPath='%APP_DIR%\installers\windows\start-lumus.bat'; $s.WorkingDirectory='%APP_DIR%'; $s.IconLocation='%ICON_PATH%'; $s.WindowStyle=7; $s.Save()"

:: 5. Windows Startup shortcut (auto-starts every morning)
echo [5/6] Adding Windows Startup shortcut...
powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Lumus.lnk'); $s.TargetPath='%APP_DIR%\installers\windows\start-lumus.bat'; $s.WorkingDirectory='%APP_DIR%'; $s.IconLocation='%ICON_PATH%'; $s.WindowStyle=7; $s.Save()"

:: 6. Allow office LAN staff PCs on port 4173 (best-effort if admin)
echo [6/6] Configuring office LAN firewall rule (port 4173)...
netsh advfirewall firewall show rule name="Lumus" >nul 2>nul
if errorlevel 1 (
  netsh advfirewall firewall add rule name="Lumus" dir=in action=allow protocol=TCP localport=4173 >nul 2>nul
)

echo.
echo ============================================
echo   Lumus installed successfully!
echo   Desktop icon created. Launching Lumus...
echo ============================================
call "%APP_DIR%\installers\windows\start-lumus.bat"
