#!/bin/bash
# Publie la version actuelle de Jarvis sur GitHub.
# L'ordi de papa la prend tout seul la prochaine fois qu'il ouvre Jarvis.
cd "$(dirname "$0")" || exit 1
DEPOT="https://github.com/samg1235/JARVIS.git"
echo ""
echo "  Publication de Jarvis"
echo ""

# 1. Outil GitHub (une seule fois) : connexion simple par le navigateur
if ! command -v gh >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "  Installation de l'outil GitHub (une seule fois)..."
    brew install gh || { echo "  Installation impossible."; read -r -p "  Entrée pour fermer"; exit 1; }
  else
    echo "  Il manque Homebrew. Installe-le depuis https://brew.sh puis relance PUBLIER."
    read -r -p "  Entrée pour fermer"; exit 1
  fi
fi
if ! gh auth status >/dev/null 2>&1; then
  echo "  Connexion à GitHub : une page va s'ouvrir, accepte avec ton compte samg1235."
  gh auth login --web --hostname github.com --git-protocol https || { read -r -p "  Entrée pour fermer"; exit 1; }
fi
gh auth setup-git >/dev/null 2>&1

# 2. Dépôt local (une seule fois)
if [ ! -d .git ]; then
  git init -q
  git branch -M main
  git remote add origin "$DEPOT"
fi
if [ -z "$(git config user.name)" ]; then
  LOGIN="$(gh api user -q .login)"
  git config user.name "$LOGIN"
  git config user.email "$LOGIN@users.noreply.github.com"
fi

# 3. Nouvelle version
date '+%Y-%m-%d %H:%M:%S' > VERSION.txt
git add -A
# Garde-fou : jamais de réglages, de mémoire ni de conversations sur GitHub
PRIVES='(^|/)(config\.json|MEMOIRE\.md)$|bob/calendrier|bob/listes|bob/ecoles|bob/(conversations|souvenirs|documents|ecran|\.bob)/|(^|/)\.venv/|(^|/)voix/'
if git ls-files | grep -Eiq "$PRIVES"; then
  echo "  ⚠ Des fichiers privés allaient être publiés. Publication annulée :"
  git ls-files | grep -Ei "$PRIVES" | sed 's/^/     /'
  git reset -q
  read -r -p "  Entrée pour fermer"; exit 1
fi
git commit -q -m "Jarvis $(cat VERSION.txt)" || true
if ! git push -q origin main 2>/dev/null; then
  # le dépôt GitHub a déjà quelque chose (ex. un README créé sur le site) : on combine
  git pull -q --no-rebase --no-edit --allow-unrelated-histories -X ours origin main
  git push -q origin main || { echo "  ⚠ Envoi impossible. Copie ce message à Claude."; read -r -p "  Entrée pour fermer"; exit 1; }
fi

# 4. Zip à jour (pour une nouvelle installation)
python3 - <<'PY'
import os, zipfile
EXCLURE_DOSSIERS = {'.git','.venv','voix','__pycache__','node_modules','.bob','conversations','souvenirs','documents','ecran','_to_delete'}
EXCLURE_FICHIERS = {'config.json','MEMOIRE.md','calendrier.json','listes.json','ecoles.json','.DS_Store','start.bat','install-voix.bat','install-ecoute.bat','capture.js','dernier-test.txt'}
with zipfile.ZipFile('JARVIS-Windows.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for dossier, sous, fichiers in os.walk('.'):
        sous[:] = [d for d in sous if d not in EXCLURE_DOSSIERS]
        for f in fichiers:
            if f in EXCLURE_FICHIERS or f.endswith('.command') or f.endswith('.zip') or f == '.gitignore':
                continue
            chemin = os.path.join(dossier, f)
            z.write(chemin, os.path.join('JARVIS', os.path.relpath(chemin, '.')))
    for d in ('bob/ecran/', 'bob/documents/', 'bob/conversations/', 'bob/souvenirs/'):
        z.writestr('JARVIS/' + d, '')
PY

echo ""
echo "  ✓ Version $(cat VERSION.txt) publiée."
echo "    Papa l'aura la prochaine fois qu'il ouvre Jarvis."
echo ""
read -r -p "  Entrée pour fermer"
