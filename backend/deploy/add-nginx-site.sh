#!/usr/bin/env bash
# Adds a NEW nginx site for the API on its own subdomain. Never edits existing sites.
# If the new config fails `nginx -t`, it is removed again and nginx is not reloaded.
# Usage: sudo bash deploy/add-nginx-site.sh cards-api.example.com
set -euo pipefail
DOMAIN="${1:-}"; [ -n "$DOMAIN" ] || { echo "usage: $0 <subdomain>"; exit 1; }
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "invalid domain"; exit 1; }
cd "$(dirname "$0")/.."
PORT=$(grep -E '^API_PORT=' .env 2>/dev/null | cut -d= -f2); PORT=${PORT:-4100}

command -v nginx >/dev/null || { echo "nginx not found. Point your existing reverse proxy at http://127.0.0.1:$PORT instead."; exit 1; }
if [ -d /etc/nginx/sites-available ]; then
  AVAIL=/etc/nginx/sites-available/business-cards-api; ENABLED=/etc/nginx/sites-enabled/business-cards-api
else
  AVAIL=/etc/nginx/conf.d/business-cards-api.conf; ENABLED=""
fi
[ -e "$AVAIL" ] && { echo "$AVAIL already exists — not overwriting. Edit it by hand if needed."; exit 1; }
if grep -RqsE "server_name[^;]*\b${DOMAIN//./\\.}\b" /etc/nginx/; then
  echo "Another nginx site already uses server_name $DOMAIN — not touching it."; exit 1
fi
nginx -t >/dev/null 2>&1 || { echo "Your current nginx config already fails 'nginx -t'; fix that first. Nothing changed."; exit 1; }

sed -e "s/cards-api.YOURDOMAIN.com/$DOMAIN/" -e "s/127.0.0.1:4100/127.0.0.1:$PORT/" deploy/nginx.conf.example > "$AVAIL"
[ -n "$ENABLED" ] && ln -s "$AVAIL" "$ENABLED"
if ! nginx -t; then
  rm -f "$AVAIL"; [ -n "$ENABLED" ] && rm -f "$ENABLED"
  echo "New site failed nginx -t; removed it again. Nginx was not reloaded."; exit 1
fi
systemctl reload nginx
echo "Added $DOMAIN -> 127.0.0.1:$PORT (HTTP). For HTTPS run: sudo certbot --nginx -d $DOMAIN"
