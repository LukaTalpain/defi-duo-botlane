#!/usr/bin/env bash
# Double-clic (macOS : renomme en lancer.command) ou ./lancer.sh
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js n'est pas installé : https://nodejs.org"; exit 1; }
node server.js
