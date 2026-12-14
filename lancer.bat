@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js introuvable : telecharge-le sur https://nodejs.org puis relance. & pause & exit /b 1)
node server.js
pause
