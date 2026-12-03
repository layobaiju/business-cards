#!/usr/bin/env bash
# Business Cards API — native install/update (no Docker).
#
# Creates ONLY these things, and refuses to continue if any of them already exists and isn't ours:
#   - Linux system user  : bcards            (no login shell, no home)
#   - Private Node.js    : <backend>/.runtime (your system node/npm/PM2 are not used or changed)
#   - PostgreSQL         : database business_cards + role bcards_api inside your EXISTING server
#                          (other databases, users and pg_hba.conf are not changed)
#   - systemd service    : business-cards-api (listens on 127.0.0.1:<API_PORT> only)
#
# Usage (as root, from the cloned repo — keep it under /opt, not /root):
#   bash deploy/install.sh                       # first install (port 4100) or update
#   API_PORT=4200 bash deploy/install.sh         # first install on another port
#   bash deploy/install.sh --install-postgres    # also apt-install PostgreSQL if the server has none
set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SERVICE=business-cards-api
APP_USER=bcards
DB_NAME=business_cards
DB_ROLE=bcards_api
NODE_VERSION="${NODE_VERSION:-v22.23.5}"
RUNTIME="$BACKEND_DIR/.runtime"
UNIT="/etc/systemd/system/$SERVICE.service"
MARK="managed-by: business-cards deploy/install.sh"
ENV_FILE="$BACKEND_DIR/.env"
INSTALL_PG=0; [ "${1:-}" = "--install-postgres" ] && INSTALL_PG=1

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }
as_pg() { runuser -u postgres -- "$@"; }
psql_admin() { as_pg psql -X -v ON_ERROR_STOP=1 -qtA "$@"; }

port_in_use() {
  local p=$1
  if command -v ss >/dev/null && ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$p\$"; then return 0; fi
  if command -v netstat >/dev/null && netstat -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$p\$"; then return 0; fi
  (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null && return 0
  return 1
}

# ---------------------------------------------------------------- preflight
[ "$(id -u)" = 0 ] || die "Run as root (sudo bash deploy/install.sh)."
command -v systemctl >/dev/null || die "systemd is required."
for c in curl tar sha256sum runuser useradd; do command -v $c >/dev/null || die "Missing required command: $c"; done
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "Unsupported CPU $(uname -m)";; esac
case "$BACKEND_DIR" in /root/*|/home/*) die "Put the code under /opt (e.g. /opt/business-cards), not in a home directory: the service user must be able to read it.";; esac

if ! command -v psql >/dev/null || ! id postgres >/dev/null 2>&1; then
  if [ $INSTALL_PG = 1 ]; then
    command -v apt-get >/dev/null || die "--install-postgres supports Debian/Ubuntu only. Install PostgreSQL yourself, then re-run."
    port_in_use 5432 && die "Port 5432 is already in use by something else; not installing PostgreSQL."
    say "Installing PostgreSQL (apt)"
    DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql >/dev/null
  else
    die "PostgreSQL is not installed. Re-run with --install-postgres to install it (Debian/Ubuntu), or install it yourself."
  fi
fi
psql_admin -c 'select 1' >/dev/null 2>&1 || die "Cannot reach PostgreSQL as the 'postgres' admin user. Is the PostgreSQL service running?"
PG_PORT=$(psql_admin -c 'show port')

FIRST=1
if [ -f "$ENV_FILE" ]; then
  grep -q "^# $MARK" "$ENV_FILE" || die "$ENV_FILE exists but wasn't created by this script. Move it away first."
  FIRST=0
fi

# ---------------------------------------------------------------- conflict checks
if [ -f "$UNIT" ] && ! grep -q "$MARK" "$UNIT"; then die "$UNIT exists and isn't ours. Not touching it."; fi
if [ $FIRST = 1 ]; then
  API_PORT="${API_PORT:-4100}"
  [[ "$API_PORT" =~ ^[0-9]+$ ]] || die "API_PORT must be a number"
  port_in_use "$API_PORT" && die "Port $API_PORT is already used by another app. Pick a free one: API_PORT=4200 bash deploy/install.sh"
  if id "$APP_USER" >/dev/null 2>&1 && [ "$(getent passwd "$APP_USER" | cut -d: -f5)" != "business-cards api" ]; then
    die "A Linux user '$APP_USER' already exists and isn't ours."
  fi
  [ -n "$(psql_admin -c "select 1 from pg_database where datname='$DB_NAME'")" ] && die "PostgreSQL database '$DB_NAME' already exists. Not touching it."
  [ -n "$(psql_admin -c "select 1 from pg_roles where rolname='$DB_ROLE'")" ] && die "PostgreSQL role '$DB_ROLE' already exists. Not touching it."
else
  API_PORT=$(grep -E '^API_PORT=' "$ENV_FILE" | cut -d= -f2)
fi

# ---------------------------------------------------------------- service user
if ! id "$APP_USER" >/dev/null 2>&1; then
  say "Creating system user $APP_USER"
  useradd --system --no-create-home --home-dir /nonexistent --shell "$(command -v nologin || echo /usr/sbin/nologin)" \
    --comment "business-cards api" "$APP_USER"
fi

# ---------------------------------------------------------------- private Node.js
NODE_DIR="$RUNTIME/node-$NODE_VERSION-linux-$ARCH"
if [ ! -x "$NODE_DIR/bin/node" ]; then
  say "Downloading private Node.js $NODE_VERSION (system Node is not changed)"
  mkdir -p "$RUNTIME/dl"
  base="https://nodejs.org/dist/$NODE_VERSION"
  tarball="node-$NODE_VERSION-linux-$ARCH.tar.xz"
  curl -fsSL "$base/$tarball" -o "$RUNTIME/dl/$tarball"
  curl -fsSL "$base/SHASUMS256.txt" -o "$RUNTIME/dl/SHASUMS256.txt"
  (cd "$RUNTIME/dl" && grep " $tarball\$" SHASUMS256.txt | sha256sum -c - >/dev/null) || die "Node.js download checksum mismatch"
  tar -xJf "$RUNTIME/dl/$tarball" -C "$RUNTIME"
  rm -rf "$RUNTIME/dl"
fi
NODE_BIN="$NODE_DIR/bin/node"

# ---------------------------------------------------------------- database + .env (first run)
CREATED_DB=0
rollback() {
  if [ $CREATED_DB = 1 ]; then
    psql_admin -c "DROP DATABASE IF EXISTS $DB_NAME" -c "DROP ROLE IF EXISTS $DB_ROLE" >/dev/null 2>&1 || true
    rm -f "$ENV_FILE"
    echo "Rolled back: removed database $DB_NAME, role $DB_ROLE and .env" >&2
  fi
}
trap 'rollback' ERR

if [ $FIRST = 1 ]; then
  rand() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
  DB_PASS=$(rand)
  say "Creating PostgreSQL role $DB_ROLE and database $DB_NAME"
  CREATED_DB=1
  as_pg psql -X -v ON_ERROR_STOP=1 -q -v pw="$DB_PASS" <<SQL
CREATE ROLE $DB_ROLE LOGIN PASSWORD :'pw';
CREATE DATABASE $DB_NAME OWNER $DB_ROLE;
REVOKE ALL ON DATABASE $DB_NAME FROM PUBLIC;
SQL
  (umask 077; cat > "$ENV_FILE" <<ENV
# $MARK
NODE_ENV=production
HOST=127.0.0.1
API_PORT=$API_PORT
PORT=$API_PORT
DATABASE_URL=postgres://$DB_ROLE:$DB_PASS@127.0.0.1:$PG_PORT/$DB_NAME
JWT_SECRET=$(rand)$(rand)
ACCESS_TOKEN_TTL_SEC=900
REFRESH_TOKEN_TTL_DAYS=30
TRUST_PROXY=1
ENV
  )
  # The app connects over TCP with a password; we don't edit pg_hba.conf, so verify it's allowed.
  if ! PGPASSWORD="$DB_PASS" psql -X -h 127.0.0.1 -p "$PG_PORT" -U "$DB_ROLE" -d "$DB_NAME" -c 'select 1' >/dev/null 2>&1; then
    rollback; CREATED_DB=0
    die "PostgreSQL refused a password login from 127.0.0.1 (pg_hba.conf). Add this line to pg_hba.conf above other 'host' lines, reload PostgreSQL, and re-run:
    host  $DB_NAME  $DB_ROLE  127.0.0.1/32  scram-sha-256"
  fi
fi
# systemd reads EnvironmentFile as root before dropping privileges, so secrets stay root-only.
chown root:root "$ENV_FILE" && chmod 600 "$ENV_FILE"

# ---------------------------------------------------------------- build
# Built by root and left root-owned + world-readable: the service user can run the code but
# cannot modify it (or this script). Package install scripts are disabled (none are needed).
say "Installing dependencies and building"
umask 022
mkdir -p "$RUNTIME/home"
build() { env npm_config_update_notifier=false HOME="$RUNTIME/home" PATH="$NODE_DIR/bin:/usr/bin:/bin" npm_config_ignore_scripts=true "$@"; }
(cd "$BACKEND_DIR" && build npm ci --no-audit --no-fund --loglevel=error && build npm run build --silent && build npm prune --omit=dev --no-audit --no-fund --loglevel=error)
rm -rf "$RUNTIME/home"
runuser -u "$APP_USER" -- test -r "$BACKEND_DIR/dist/server.js" || die "User $APP_USER cannot read $BACKEND_DIR (check that /opt and the repo folder are world-readable)."
CREATED_DB=0

# ---------------------------------------------------------------- systemd service
say "Writing $UNIT"
cat > "$UNIT" <<UNITEOF
# $MARK
[Unit]
Description=Business Cards API
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$BACKEND_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$NODE_BIN $BACKEND_DIR/dist/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
MemoryMax=512M

[Install]
WantedBy=multi-user.target
UNITEOF
systemctl daemon-reload
if [ $FIRST = 1 ]; then systemctl enable --now "$SERVICE"; else systemctl restart "$SERVICE"; fi

say "Waiting for the API on 127.0.0.1:$API_PORT"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$API_PORT/health" >/dev/null 2>&1; then
    say "API is up: http://127.0.0.1:$API_PORT/health"
    cat <<MSG

Done. Only the bcards user, the $DB_NAME database/$DB_ROLE role and the $SERVICE service were created.
Logs:    journalctl -u $SERVICE -f
Next (optional) public HTTPS on its own subdomain:
         bash deploy/add-nginx-site.sh cards-api.YOURDOMAIN.com
MSG
    exit 0
  fi
  sleep 2
done
journalctl -u "$SERVICE" -n 40 --no-pager 2>/dev/null || true
die "API did not start. See: journalctl -u $SERVICE -n 100"
