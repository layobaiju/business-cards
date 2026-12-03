#!/usr/bin/env bash
# Removes ONLY the business-cards service. Database and user are kept unless --delete-data.
set -euo pipefail
BACKEND_DIR="$(cd "$(dirname "$0")/.." && pwd)"
UNIT=/etc/systemd/system/business-cards-api.service
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
if [ -f "$UNIT" ]; then
  grep -q "managed-by: business-cards deploy/install.sh" "$UNIT" || { echo "$UNIT isn't ours"; exit 1; }
  systemctl disable --now business-cards-api || true
  rm -f "$UNIT" && systemctl daemon-reload
fi
if [ "${1:-}" = "--delete-data" ]; then
  read -r -p "Permanently delete database business_cards, role bcards_api and user bcards? Type DELETE: " a
  [ "$a" = "DELETE" ] || exit 1
  runuser -u postgres -- psql -X -q -c "DROP DATABASE IF EXISTS business_cards" -c "DROP ROLE IF EXISTS bcards_api"
  id bcards >/dev/null 2>&1 && userdel bcards
  rm -rf "$BACKEND_DIR/.runtime" "$BACKEND_DIR/.env"
fi
echo "business-cards-api removed. (nginx site, if added: /etc/nginx/sites-*/business-cards-api — remove by hand.)"
