@echo off
setlocal EnableExtensions
title Installation de JARVIS
cd /d "%~dp0"
echo.
echo   ===================================
echo     Installation de JARVIS
echo   ===================================
echo   (5 a 10 minutes. Laisse la fenetre ouverte.)
echo.

rem --- 1. Jarvis va dans un dossier fixe : C:\Users\<nom>\JARVIS
set "CIBLE=%USERPROFILE%\JARVIS"
if /i "%~dp0"=="%CIBLE%\" goto dossier_ok
echo [1/7] Copie de Jarvis dans %CIBLE%
robocopy "%~dp0." "%CIBLE%" /E /NFL /NDL /NJH /NJS /NP /XF config.json >nul
cd /d "%CIBLE%"
:dossier_ok

where winget >nul 2>nul
if errorlevel 1 (
  echo.
  echo   winget est introuvable. Ouvre le Microsoft Store, cherche "App Installer",
  echo   mets-le a jour, puis relance INSTALLER.bat.
  pause
  exit /b 1
)

rem --- 2. Node.js
echo [2/7] Node.js
set "PATH=%ProgramFiles%\nodejs;%APPDATA%\npm;%PATH%"
where node >nul 2>nul
if not errorlevel 1 goto node_ok
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements --silent
where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js ne s'est pas installe. Redemarre l'ordinateur et relance INSTALLER.bat.
  pause
  exit /b 1
)
:node_ok

rem --- 3. Python (pour la voix quebecoise)
echo [3/7] Python
if exist ".venv\Scripts\python.exe" goto venv_ok
set "PY="
for /f "delims=" %%i in ('py -3 -c "import sys;print(sys.executable)" 2^>nul') do set "PY=%%i"
if defined PY goto py_ok
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if defined PY goto py_ok
winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements --silent
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if defined PY goto py_ok
echo   Python ne s'est pas installe. Jarvis va utiliser la voix de Windows (moins belle).
goto voix_fin
:py_ok
"%PY%" -m venv .venv
:venv_ok

rem --- 4. Voix
echo [4/7] Voix quebecoise
".venv\Scripts\python.exe" -m pip install --upgrade pip -q --disable-pip-version-check
".venv\Scripts\python.exe" -m pip install edge-tts -q --disable-pip-version-check
:voix_fin

rem --- 5. ChatGPT (Codex)
echo [5/7] ChatGPT (Codex)
where codex >nul 2>nul
if errorlevel 1 call npm install -g @openai/codex --silent
call codex login status >nul 2>nul
if not errorlevel 1 goto login_ok
echo.
echo   Une page Internet va s'ouvrir : connecte-toi avec le compte ChatGPT de papa.
echo.
call codex login
:login_ok

rem --- Reglages de depart
if not exist config.json (
  > config.json echo {"nom": "Sylvain", "cerveau": "auto-chatgpt", "reconnaissance": "navigateur"}
)

rem --- 6. Test
echo [6/7] Test de ChatGPT (30 a 60 secondes)
node outils\test-codex.js

rem --- 7. Raccourci
echo [7/7] Icone JARVIS sur le Bureau
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\JARVIS.lnk'); $s.TargetPath='%CD%\JARVIS.bat'; $s.WorkingDirectory='%CD%'; $s.WindowStyle=7; $s.IconLocation='%CD%\public\jarvis.ico'; $s.Save()"

echo.
echo   ===================================
echo     JARVIS est installe.
echo     Double-clique l'icone JARVIS sur le Bureau.
echo   ===================================
echo.
pause
start "" "%CD%\JARVIS.bat"
