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

rem --- 3. Python (pour la voix quebecoise et Whisper)
echo [3/7] Python
if exist ".venv\Scripts\python.exe" goto venv_ok
call :trouver_python
if defined PY goto py_ok
echo   Installation de Python...
winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements --silent
call :trouver_python
if defined PY goto py_ok
echo   Python introuvable : Jarvis va utiliser la voix et l'ecoute d'Edge.
goto voix_fin
:py_ok
echo   Python : %PY%
"%PY%" -m venv .venv
if not exist ".venv\Scripts\python.exe" (
  echo   Impossible de preparer Python : Jarvis va utiliser la voix et l'ecoute d'Edge.
  goto voix_fin
)
:venv_ok

rem --- 4. Voix et oreilles : voix quebecoise + Whisper (comprend la voix, sur l'ordi, gratuit)
echo [4/7] Voix quebecoise et Whisper
".venv\Scripts\python.exe" -m pip install --upgrade pip -q --disable-pip-version-check
".venv\Scripts\python.exe" -m pip install edge-tts faster-whisper -q --disable-pip-version-check
if errorlevel 1 echo   La voix ou Whisper n'a pas pu s'installer : Jarvis va utiliser ceux d'Edge.
rem Whisper choisit tout seul : le gros modele avec une carte NVIDIA, le petit sur le processeur seul
rem (mesure : le gros prend ~6 s par phrase sur un processeur, moins d'une seconde sur une carte NVIDIA)
".venv\Scripts\python.exe" -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8')"
if errorlevel 1 echo   Whisper n'est pas pret : Jarvis va utiliser l'ecoute d'Edge pour l'instant.
where nvidia-smi >nul 2>nul
if errorlevel 1 goto voix_fin
echo   Carte NVIDIA trouvee : Whisper va s'en servir. Telechargement d'environ 2,5 Go, une seule fois...
".venv\Scripts\python.exe" -m pip install nvidia-cublas-cu12 -q --disable-pip-version-check
".venv\Scripts\python.exe" -c "from faster_whisper import WhisperModel; WhisperModel('large-v3-turbo', device='cpu', compute_type='int8')"
:voix_fin

rem --- 5. Claude, le cerveau de Jarvis
echo [5/7] Claude
rem Claude a besoin de Git pour Windows
where git >nul 2>nul
if not errorlevel 1 goto git_ok
if exist "%ProgramFiles%\Git\bin\bash.exe" goto git_ok
echo   Installation de Git...
winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements --silent
:git_ok
where claude >nul 2>nul
if errorlevel 1 call npm install -g @anthropic-ai/claude-code --silent

rem --- Reglages de depart
if not exist config.json (
  > config.json echo {"nom": "", "cerveau": "claude", "reconnaissance": "auto", "versionReglages": 2}
)

rem --- 6. Test : Claude repond-il ?
echo [6/7] Test de Claude (30 a 60 secondes)
node outils\test-claude.js
if not errorlevel 2 goto claude_ok
echo.
echo   Claude n'est pas encore connecte. Il va s'ouvrir dans cette fenetre :
echo     1. Choisis les couleurs avec Entree.
echo     2. Choisis "Claude account with subscription".
echo     3. Connecte-toi dans la page Internet avec le compte Claude de papa.
echo     4. Quand c'est fini, tape  /exit  puis Entree.
echo.
pause
call claude
node outils\test-claude.js
:claude_ok

rem --- 7. Raccourci
echo [7/7] Icones JARVIS (Bureau, menu Demarrer, demarrage de l'ordi)
powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\outils\raccourcis.ps1"

echo.
echo   ===================================
echo     JARVIS est installe.
echo     Pour l'avoir dans la barre en bas : menu Demarrer,
echo     clic droit sur JARVIS, Epingler a la barre des taches.
echo   ===================================
echo.
pause
start "" "%CD%\JARVIS.bat"
exit /b 0

:trouver_python
set "PY="
for /f "delims=" %%i in ('py -3 -c "import sys;print(sys.executable)" 2^>nul') do set "PY=%%i"
if defined PY exit /b 0
for /d %%d in ("%LOCALAPPDATA%\Programs\Python\Python3*") do if exist "%%d\python.exe" set "PY=%%d\python.exe"
if defined PY exit /b 0
for /d %%d in ("%ProgramFiles%\Python3*") do if exist "%%d\python.exe" set "PY=%%d\python.exe"
if defined PY exit /b 0
for /f "delims=" %%i in ('where python 2^>nul ^| findstr /v /i "WindowsApps"') do if not defined PY set "PY=%%i"
exit /b 0
