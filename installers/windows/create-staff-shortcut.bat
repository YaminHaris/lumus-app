@echo off
setlocal EnableDelayedExpansion
title Lumus Staff PC Shortcut Setup

echo ============================================
echo   Lumus - Staff PC Desktop Icon Setup
echo ============================================
echo.
set /p HOST_IP="Enter the Office Host PC IP (e.g. 192.168.1.50): "
if "%HOST_IP%"=="" (
  echo [ERROR] Host IP cannot be empty.
  pause
  exit /b 1
)

set "TARGET_URL=http://%HOST_IP%:4173"
set "ICON_PATH=%~dp0lumus.ico"

set "BROWSER_EXE="
for %%b in (
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
) do (
  if exist %%b if "!BROWSER_EXE!"=="" set "BROWSER_EXE=%%~b"
)

if "!BROWSER_EXE!"=="" (
  echo [ERROR] Microsoft Edge or Google Chrome not found.
  pause
  exit /b 1
)

powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\Lumus.lnk'); $s.TargetPath='!BROWSER_EXE!'; $s.Arguments='--app=%TARGET_URL%'; $s.IconLocation='%ICON_PATH%'; $s.Save()"

echo.
echo ============================================
echo   Done! A 'Lumus' app icon is now on your Desktop.
echo   Double-click it anytime to open Lumus.
echo ============================================
pause
