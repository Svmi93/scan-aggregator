@echo off
title Scan Aggregator (PC + Mobile)
cd /d "%~dp0"
echo ===================================================
echo   Demarrage de Scan Aggregator (PC + Telephone)...
echo ===================================================
start "" http://127.0.0.1:3001
node backend/server.js
pause
