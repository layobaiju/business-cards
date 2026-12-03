#!/usr/bin/env bash
# Dumps the business_cards database to backend/backups/<timestamp>.sql.gz (run as root)
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups && chmod 700 backups
f="backups/business_cards_$(date +%Y%m%d_%H%M%S).sql.gz"
runuser -u postgres -- pg_dump business_cards | gzip > "$f"
echo "Wrote $f"
