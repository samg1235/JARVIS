#!/bin/bash
# Examen de Jarvis : ~30 vraies questions de garage, notées automatiquement.
# Utilise des crédits du cerveau choisi dans les Réglages (Claude ou ChatGPT).
cd "$(dirname "$0")" || exit 1
echo ""
echo "  Examen de Jarvis (2 à 5 minutes)…"
node outils/examen.js "$@"
open outils/examen-resultat.txt 2>/dev/null
read -r -p "  Entrée pour fermer"
