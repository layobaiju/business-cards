#!/usr/bin/env bash
# Installs / updates the Business Cards API as a self-contained Docker stack.
#
# Safety: this script only creates or updates things named "bcards-*" / "business-cards".
# It never stops, restarts or edits other containers, databases, PM2 apps or nginx sites.
# It aborts instead of overwriting anything it didn't create.
#
# Usage:  cd backend && sudo bash deploy/install.sh            (first install or update)
#         API_PORT=4200 sudo bash deploy/install.sh             (pick a different host port)
set -euo pipefail

cd "$(dirname "$0")/.."
PROJECT=business-cards
say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "Docker is not installed. Install Docker Engine first (https://docs.docker.com/engine/install/)."
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 plugin missing (docker compose)."
docker info >/dev/null 2>&1 || die "Cannot talk to the Docker daemon (run with sudo or add your user to the docker group)."

# 1. Our container names must be free, or already belong to this project.
for c in bcards-api bcards-db; do
  if docker inspect "$c" >/dev/null 2>&1; then
    owner=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' "$c")
    [ "$owner" = "$PROJECT" ] || die "A container named $c already exists and belongs to '$owner'. Not touching it."
  fi
done
for n in bcards_internal bcards_edge; do
  if docker network inspect "$n" >/dev/null 2>&1; then
    owner=$(docker network inspect -f '{{ index .Labels "com.docker.compose.project" }}' "$n")
    [ "$owner" = "$PROJECT" ] || die "A Docker network named $n already exists (owner '$owner'). Not touching it."
  fi
done
if docker volume inspect bcards_pgdata >/dev/null 2>&1; then
  owner=$(docker volume inspect -f '{{ index .Labels "com.docker.compose.project" }}' bcards_pgdata)
  [ "$owner" = "$PROJECT" ] || die "A Docker volume named bcards_pgdata exists (owner '$owner'). Not touching it."
fi

# 2. Config: create .env once with random secrets; never overwrite an existing one.
rand() { head -c 48 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
if [ ! -f .env ]; then
  port="${API_PORT:-4100}"
  say "Creating .env (port $port, random secrets)"
  umask 077
  cat > .env <<ENV
API_PORT=$port
POSTGRES_PASSWORD=$(rand)
JWT_SECRET=$(rand)
ACCESS_TOKEN_TTL_SEC=900
REFRESH_TOKEN_TTL_DAYS=30
TRUST_PROXY=1
ENV
else
  say "Using existing .env"
fi
chmod 600 .env
port=$(grep -E '^API_PORT=' .env | cut -d= -f2)
port=${port:-4100}

# 3. The host port must be free unless it's our own running API.
port_in_use() {
  local p=$1
  # (a) a process listening on the host
  if command -v ss >/dev/null && ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$p\$"; then return 0; fi
  if command -v netstat >/dev/null && netstat -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$p\$"; then return 0; fi
  # (b) another container publishing it (not always visible to ss)
  if docker ps --format '{{.Names}} {{.Ports}}' | grep -v '^bcards-api ' | grep -qE "[:.]$p->"; then return 0; fi
  # (c) anything accepting connections on it
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then return 0; fi
  return 1
}
if [ -z "$(docker ps -q -f name='^bcards-api$')" ] && port_in_use "$port"; then
  die "Port $port is already used by another program. Pick a free one: edit API_PORT in backend/.env (or delete .env and run: API_PORT=4200 bash deploy/install.sh)."
fi

# 4. Build and start only this project's services.
say "Building and starting the business-cards stack"
docker compose -p "$PROJECT" up -d --build

say "Waiting for the API to become healthy on 127.0.0.1:$port"
for i in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then
    say "API is up: http://127.0.0.1:$port/health"
    docker compose -p "$PROJECT" ps
    cat <<MSG

Done. Nothing outside the business-cards stack was changed.

Next (optional) — expose it over HTTPS on its own subdomain:
  sudo bash deploy/add-nginx-site.sh cards-api.YOURDOMAIN.com
Then set expo.extra.apiUrl in app/app.json to https://cards-api.YOURDOMAIN.com
MSG
    exit 0
  fi
  sleep 2
done
docker compose -p "$PROJECT" logs --tail 50 api
die "API did not become healthy. See logs above (docker compose -p $PROJECT logs api)."
