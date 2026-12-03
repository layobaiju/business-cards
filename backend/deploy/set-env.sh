#!/usr/bin/env bash
# Change one setting in backend/.env and restart the service (run as root from backend/):
#   bash deploy/set-env.sh GOOGLE_CLIENT_IDS 1234-abc.apps.googleusercontent.com
#   bash deploy/set-env.sh APP_DOWNLOAD_URL https://play.google.com/store/apps/details?id=com.businesscards.app
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
KEY="${1:-}"; VAL="${2:-}"
case "$KEY" in
  GOOGLE_CLIENT_IDS|APP_DOWNLOAD_URL|PUBLIC_BASE_URL|ADMIN_SESSION_HOURS) ;;
  *) echo "Allowed: GOOGLE_CLIENT_IDS, APP_DOWNLOAD_URL, PUBLIC_BASE_URL, ADMIN_SESSION_HOURS"; exit 1 ;;
esac
[[ "$VAL" =~ ^[A-Za-z0-9.,:/?=_%\&+-]*$ ]] || { echo "Value has unexpected characters"; exit 1; }
tmp=$(mktemp)
grep -v "^$KEY=" .env > "$tmp" || true
echo "$KEY=$VAL" >> "$tmp"
cat "$tmp" > .env && rm -f "$tmp"
chown root:root .env && chmod 600 .env
systemctl restart business-cards-api
echo "Set $KEY and restarted business-cards-api."
