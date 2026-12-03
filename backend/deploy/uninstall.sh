#!/usr/bin/env bash
# Stops and removes ONLY the business-cards stack. Data is kept unless you pass --delete-data.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${1:-}" = "--delete-data" ]; then
  read -r -p "Permanently delete the business-cards database volume? Type DELETE: " a
  [ "$a" = "DELETE" ] || exit 1
  docker compose -p business-cards down -v
else
  docker compose -p business-cards down
fi
echo "business-cards stack removed. (nginx site, if added: /etc/nginx/sites-*/business-cards-api — remove by hand.)"
