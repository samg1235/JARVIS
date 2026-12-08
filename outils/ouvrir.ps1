# Ouvre Jarvis comme une application : le moteur roule cache, la fenetre s'ouvre.
#   -Fond    : demarre seulement le moteur (au demarrage de l'ordi), sans ouvrir la fenetre
#   -SansMaj : ne verifie pas les mises a jour (deja fait)
param([switch]$Fond, [switch]$SansMaj)
$ProgressPreference = 'SilentlyContinue'   # la barre de progression rend les telechargements tres lents
# Un seul lancement a la fois (s'il double-clique plusieurs fois)
$verrou = New-Object System.Threading.Mutex($false, 'Local\JarvisOuvrir')
if (-not $verrou.WaitOne(0)) { exit 0 }
$racine = Split-Path -Parent $PSScriptRoot
$adresse = 'http://localhost:4321'
$moteur = 'http://127.0.0.1:4321'
$env:Path = "$env:ProgramFiles\nodejs;$env:APPDATA\npm;$env:Path"

function EnMarche {
  try { Invoke-WebRequest -UseBasicParsing "$moteur/api/ping" -TimeoutSec 3 | Out-Null; return $true } catch {}
  try { Invoke-WebRequest -UseBasicParsing "$moteur/api/etat" -TimeoutSec 5 | Out-Null; return $true } catch { return $false }
}
function Arreter {
  try { Invoke-WebRequest -UseBasicParsing -Method Post "$moteur/api/quitter" -TimeoutSec 3 | Out-Null } catch {}
  Start-Sleep -Seconds 2
  Get-NetTCPConnection -LocalPort 4321 -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}
function Demarrer {
  $journal = Join-Path $racine 'bob\.bob\serveur.log'
  New-Item -ItemType Directory -Force (Split-Path $journal) | Out-Null
  Start-Process -FilePath $env:ComSpec -ArgumentList "/c node server.js > `"$journal`" 2>&1" -WorkingDirectory $racine -WindowStyle Hidden
  for ($i = 0; $i -lt 90; $i++) {   # jusqu'a ~2 minutes : un vieil ordi qui vient de demarrer peut etre lent
    Start-Sleep -Seconds 1
    if (EnMarche) { return $true }
  }
  return $false
}

$marche = EnMarche

# Nouvelle version sur GitHub ? On arrete, on met a jour, on repart.
if (-not $SansMaj) {
  & "$PSScriptRoot\mise-a-jour.ps1" -Auto -Verifier
  if ($LASTEXITCODE -eq 10) {
    if ($marche) { Arreter; $marche = $false }
    # Fenetre visible pendant la mise a jour, pour qu'on voie que ca travaille
    Start-Process powershell -Wait -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      "`$ProgressPreference='SilentlyContinue'; `$host.UI.RawUI.WindowTitle='JARVIS'; Write-Host ''; Write-Host '  Jarvis se met a jour, une petite minute...'; & '$PSScriptRoot\mise-a-jour.ps1' -Auto")
  }
}

if (-not $marche) {
  if (-not (Demarrer)) {
    # Reparation : on retelecharge tout le programme (un fichier a pu etre abime) et on reessaie
    Get-NetTCPConnection -LocalPort 4321 -State Listen -ErrorAction SilentlyContinue |
      ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
    Start-Process powershell -Wait -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      "`$ProgressPreference='SilentlyContinue'; `$host.UI.RawUI.WindowTitle='JARVIS'; Write-Host ''; Write-Host '  Jarvis se repare, une petite minute...'; & '$PSScriptRoot\mise-a-jour.ps1' -Auto -Forcer")
    if (-not (Demarrer)) {
      $fin = ''
      try { $fin = (Get-Content (Join-Path $racine 'bob\.bob\serveur.log') -Tail 12 -ErrorAction Stop) -join "`n" } catch {}
      Add-Type -AssemblyName PresentationFramework
      [System.Windows.MessageBox]::Show("Jarvis n'a pas pu demarrer.`nPrends ce message en photo pour Samuel :`n`n$fin", 'JARVIS') | Out-Null
      exit 1
    }
  }
}

if (-not $Fond) {
  Start-Process msedge "--app=$adresse --start-maximized"
}
