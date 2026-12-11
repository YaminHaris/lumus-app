@echo off
cd /d "%~dp0..\.."
set "NODE_ENV=production"

:: Start Lumus backend in background if port 4173 is not yet listening
powershell -NoProfile -Command "if (-not (Test-NetConnection -ComputerName 127.0.0.1 -Port 4173 -InformationLevel Quiet)) { Start-Process -WindowStyle Hidden -FilePath 'node' -ArgumentList 'server\index.js' }"

timeout /t 2 /nobreak >nul

:: Open as standalone desktop app window in Edge or Chrome
where msedge >nul 2>nul && (start "" msedge --app=http://localhost:4173 & exit /b 0)
where chrome >nul 2>nul && (start "" chrome --app=http://localhost:4173 & exit /b 0)
start "" http://localhost:4173
