# Met Jarvis a jour depuis GitHub. Garde les reglages, la memoire et les conversations.
param([switch]$Auto, [switch]$Verifier, [switch]$Forcer)
$ProgressPreference = 'SilentlyContinue'   # la barre de progression rend les telechargements tres lents
$racine = Split-Path -Parent $PSScriptRoot
$fichierUrl = Join-Path $racine 'mise-a-jour.txt'
$url = $null
if (Test-Path $fichierUrl) {
  $url = Get-Content $fichierUrl | Where-Object { $_ -match '^\s*https://github\.com/' } | Select-Object -First 1
}
if (-not $url) { if (-not $Auto) { Write-Host 'La mise a jour n''est pas encore configuree (mise-a-jour.txt).' }; exit 0 }
$m = [regex]::Match($url, 'github\.com/([^/\s]+)/([^/\s#?]+)')
$proprio = $m.Groups[1].Value
$depot = $m.Groups[2].Value -replace '\.git$', ''
$tmp = Join-Path $env:TEMP ('jarvis-maj-' + [guid]::NewGuid())
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $distante = (Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/$proprio/$depot/main/VERSION.txt?t=$(Get-Random)" -TimeoutSec 8 -Headers @{ 'Cache-Control' = 'no-cache' }).Content.Trim()
  $fv = Join-Path $racine 'VERSION.txt'
  $locale = if (Test-Path $fv) { (Get-Content $fv -Raw).Trim() } else { '' }
  if ($distante -eq $locale -and -not $Forcer) { if (-not $Auto) { Write-Host "Jarvis est deja a jour ($locale)." }; exit 0 }
  if ($Verifier) { exit 10 }   # une nouvelle version existe (sans la telecharger)
  Write-Host "Nouvelle version de Jarvis ($distante). Installation..."
  New-Item -ItemType Directory $tmp | Out-Null
  $zip = Join-Path $tmp 'jarvis.zip'
  Invoke-WebRequest -UseBasicParsing "https://github.com/$proprio/$depot/archive/refs/heads/main.zip" -OutFile $zip -TimeoutSec 180
  Expand-Archive $zip -DestinationPath $tmp -Force
  $src = (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName
  robocopy $src $racine /E /NFL /NDL /NJH /NJS /NP /XF config.json mise-a-jour.txt MEMOIRE.md calendrier*.json* listes.json ecoles.json* /XD .venv voix conversations documents ecran souvenirs .bob | Out-Null
  Write-Host "Jarvis est a jour ($distante)."
} catch {
  Write-Host 'Mise a jour impossible pour l''instant (Internet ?). Jarvis demarre quand meme.'
} finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
exit 0
