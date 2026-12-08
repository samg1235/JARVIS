@echo off
title JARVIS - ne pas fermer cette fenetre
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%APPDATA%\npm;%PATH%"
rem Arrete l'ancien Jarvis s'il roule encore
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":4321" ^| findstr "LISTENING"') do taskkill /f /t /pid %%p >nul 2>nul
rem Va chercher la derniere version (si configure)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0outils\mise-a-jour.ps1" -Auto
rem --- A partir d'ici : Jarvis roule en arriere-plan, sans fenetre noire ---
start "" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0outils\ouvrir.ps1" -SansMaj
exit
