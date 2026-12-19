@echo off
title PlaceTracker Full-Stack Server
cd /d "%~dp0"
echo Starting PlaceTracker (Frontend + Backend + SQLite Database)...
echo.
start "" "http://127.0.0.1:8000"
python backend\server.py
pause
