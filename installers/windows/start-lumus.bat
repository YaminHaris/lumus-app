@echo off
cd /d "%~dp0..\.."
set "NODE_ENV=production"

:: Use compiled bundle when present, otherwise fall back to server\index.js
set "ENTRY=server\index.js"
if exist "server\app.bundle.js" set "ENTRY=server\app.bundle.js"

:: Start Lumus backend in background if port 4173 is not yet listening
powershell -NoProfile -Command "if (-not (Test-NetConnection -ComputerName 127.0.0.1 -Port 4173 -InformationLevel Quiet)) { Start-Process -WindowStyle Hidden -FilePath 'node' -ArgumentList '%ENTRY%' }"

timeout /t 2 /nobreak >nul

:: Open as standalone desktop app window (no URL bar, no browser tabs)
where msedge >nul 2>nul && (start "" msedge --app=http://localhost:4173 & exit /b 0)
where chrome >nul 2>nul && (start "" chrome --app=http://localhost:4173 & exit /b 0)
start "" http://localhost:4173
