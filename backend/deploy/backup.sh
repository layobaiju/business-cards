#!/usr/bin/env bash
# Copies the SQLite data file to backend/backups/<timestamp>.db.gz safely while the API runs (run as root).
set -euo pipefail
cd "$(dirname "$0")/.."
DB=data/business-cards.db
[ -f "$DB" ] || { echo "No data file at $DB yet"; exit 1; }
NODE=$(ls -d .runtime/node-*/bin/node | head -1)
mkdir -p backups && chmod 700 backups
f="backups/business-cards_$(date +%Y%m%d_%H%M%S).db"
# VACUUM INTO writes a consistent copy even while the service is writing.
"$NODE" --no-warnings -e "new (require('node:sqlite').DatabaseSync)(process.argv[1],{readOnly:true}).exec(\"VACUUM INTO '\"+process.argv[2]+\"'\")" "$DB" "$f"
gzip "$f" && chmod 600 "$f.gz"
echo "Wrote $f.gz"
