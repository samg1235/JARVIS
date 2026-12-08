@echo off
title Mise a jour de JARVIS
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0outils\mise-a-jour.ps1"
pause
