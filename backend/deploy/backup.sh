#!/usr/bin/env bash
# Dumps the business-cards database to backups/<timestamp>.sql.gz
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups && chmod 700 backups
f="backups/business_cards_$(date +%Y%m%d_%H%M%S).sql.gz"
docker exec bcards-db pg_dump -U cards_api business_cards | gzip > "$f"
echo "Wrote $f"
