#!/bin/bash
# Jarvis — installe Whisper pour mieux comprendre ta voix. À faire une seule fois.
cd "$(dirname "$0")"
set -e
if [ ! -x .venv/bin/python ]; then
  echo "Lance d'abord install-voix.command (il crée l'environnement Python)."
  read -r -p "Appuie sur Entrée pour fermer..."
  exit 1
fi
echo "1/2  Installation de Whisper (MLX, optimisé pour les puces Apple)..."
.venv/bin/python -m pip install mlx-whisper numpy -q
echo "2/2  Téléchargement du modèle large-v3-turbo (environ 1,6 Go, une seule fois)..."
.venv/bin/python -c "import numpy as np, mlx_whisper; mlx_whisper.transcribe(np.zeros(16000, dtype=np.float32), path_or_hf_repo='mlx-community/whisper-large-v3-turbo', language='fr')"
echo ""
echo "Whisper installé. Redémarre Jarvis (Ctrl+C dans la fenêtre du serveur, puis node server.js)."
read -r -p "Appuie sur Entrée pour fermer..."
