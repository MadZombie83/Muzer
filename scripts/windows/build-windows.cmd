@echo off
setlocal
cd /d "%~dp0\..\.."

echo [1/4] Installing dependencies...
call npm ci || exit /b 1

echo [2/4] Building the web app...
call npm run build || exit /b 1

echo [3/4] Building release\Muzer-Windows-x64.exe...
node scripts\build-exe.mjs --target win-x64 || exit /b 1

echo [4/4] Building the installer...
where makensis >nul 2>nul
if errorlevel 1 (
  echo NSIS was not found on PATH. Install NSIS 3.x, then run:
  echo   node scripts\windows\build-installer.mjs
  exit /b 1
)
node scripts\windows\build-installer.mjs || exit /b 1

echo.
echo Done: release\Muzer-Setup-Windows-x64.exe
endlocal
