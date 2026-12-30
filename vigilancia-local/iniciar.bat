@echo off
chcp 65001 >nul
title Vigilancia Local - Servidor
echo.
echo   Iniciando el servidor de Vigilancia Local...
echo.

REM Verifica que Node.js este instalado
where node >nul 2>nul
if errorlevel 1 (
  echo   [ERROR] No se encontro Node.js.
  echo   Instalalo desde https://nodejs.org (version LTS^) y vuelve a intentar.
  echo.
  pause
  exit /b 1
)

REM Instala dependencias la primera vez
if not exist "node_modules" (
  echo   Instalando dependencias por primera vez, espera un momento...
  call npm install
  echo.
)

REM Arranca el servidor
node server.js

echo.
echo   El servidor se detuvo. Puedes cerrar esta ventana.
pause
