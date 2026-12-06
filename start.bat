@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Нужен Node.js: https://nodejs.org & pause & exit /b)
if not exist config.json copy config.example.json config.json >nul
start "" http://localhost:8080
node server.js
pause
