#!/bin/bash
# Test d'une minute : le mode voix temps réel de ChatGPT marche-t-il avec ton compte ChatGPT ?
cd "$(dirname "$0")" || exit 1
node outils/test-voix-realtime.js
read -r -p "  Entrée pour fermer"
