#!/bin/bash
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js 22 LTS from https://nodejs.org first, then run this again."; read -r; exit 1; }
[ -d node_modules ] || npm install || { read -r; exit 1; }
npm start
