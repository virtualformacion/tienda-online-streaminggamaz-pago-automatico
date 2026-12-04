@echo off
setlocal
cd /d "%~dp0"
call npm run preparar:cloudflare
if errorlevel 1 (
  echo.
  echo Si Wrangler no encuentra tu sesion, ejecuta npx wrangler login y vuelve a intentarlo.
  pause
  exit /b 1
)
pause
