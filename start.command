#!/bin/bash
# Jarvis — démarrage sur Mac (double-clic)
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js n'est pas installé. Installe-le depuis https://nodejs.org puis relance."
  read -r -p "Appuie sur Entrée pour fermer..."
  exit 1
fi
(sleep 1.5; open -a "Google Chrome" "http://localhost:4321" 2>/dev/null || open "http://localhost:4321") &
node server.js
