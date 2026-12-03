#!/usr/bin/env bash
# Manage admin-panel logins (run as root on the server, from backend/):
#   bash deploy/admin.sh create admin@example.com      # you type the password; it is not shown
#   bash deploy/admin.sh set-password admin@example.com
#   bash deploy/admin.sh list
#   bash deploy/admin.sh delete admin@example.com
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
[ -f .env ] || { echo "Run deploy/install.sh first."; exit 1; }
NODE=$(ls -d .runtime/node-*/bin/node | head -1)
set -a; . ./.env; set +a
# Runs as the service user so the data file keeps the right owner.
exec runuser -u bcards -- "$NODE" --no-warnings dist/cli/admin.js "$@"
