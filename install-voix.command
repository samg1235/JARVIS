#!/bin/bash
# Jarvis — installe la voix locale (Piper, open source). À faire une seule fois.
cd "$(dirname "$0")"
set -e
if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 est introuvable. Lance « xcode-select --install » puis relance ce fichier."
  read -r -p "Appuie sur Entrée pour fermer..."
  exit 1
fi
echo "1/3  Création de l'environnement Python..."
python3 -m venv .venv
echo "2/3  Installation de Piper..."
.venv/bin/python -m pip install --upgrade pip -q
.venv/bin/python -m pip install piper-tts edge-tts -q
echo "3/3  Téléchargement des voix françaises (environ 60 Mo chacune)..."
mkdir -p voix
for v in fr_FR-tom-medium fr_FR-siwis-medium fr_FR-upmc-medium; do
  .venv/bin/python -m piper.download_voices --download-dir voix "$v"
done
echo ""
echo "Voix installée. Redémarre Jarvis (Ctrl+C dans la fenêtre du serveur, puis relance)."
read -r -p "Appuie sur Entrée pour fermer..."
