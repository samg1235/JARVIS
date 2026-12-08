$ProgressPreference = 'SilentlyContinue'   # la barre de progression rend les telechargements tres lents
# Cree les icones JARVIS : Bureau, menu Demarrer, et demarrage automatique (moteur cache).
$racine = Split-Path -Parent $PSScriptRoot
$ws = New-Object -ComObject WScript.Shell
$ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
function Lien([string]$chemin, [string]$extra) {
  $s = $ws.CreateShortcut($chemin)
  $s.TargetPath = $ps
  $s.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$racine\outils\ouvrir.ps1`" $extra".Trim()
  $s.WorkingDirectory = $racine
  $s.IconLocation = "$racine\public\jarvis.ico"
  $s.WindowStyle = 7
  $s.Description = 'Jarvis, l''assistant du garage'
  $s.Save()
}
Lien ([Environment]::GetFolderPath('Desktop') + '\JARVIS.lnk') ''
Lien ([Environment]::GetFolderPath('Programs') + '\JARVIS.lnk') ''
Lien ([Environment]::GetFolderPath('Startup') + '\JARVIS.lnk') '-Fond'
exit 0
