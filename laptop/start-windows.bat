@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 22 LTS from https://nodejs.org first, then run this again. & pause & exit /b 1)
if not exist node_modules call npm install || (pause & exit /b 1)
call npm start
pause
