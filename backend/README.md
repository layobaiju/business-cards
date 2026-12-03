# Business Cards API

Standalone Node.js + Express + PostgreSQL service for the proximity business-card app.
It runs as its **own Docker stack with its own database, network and port**, independent of other apps on the VPS.

The BLE card exchange itself happens **directly between phones** and works offline; this API is only used for:

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/auth/register` · `login` · `refresh` · `logout` | Email + password accounts. Argon2id hashes, 15-min JWT access tokens, rotating refresh tokens (stored hashed; reuse revokes all sessions). |
| `GET/PUT /api/v1/me/profile` | The user's own card (validated server-side; `cardId` is immutable and unique). |
| `GET/PUT /api/v1/me/sharing` | Default sharing preferences. |
| `GET /api/v1/contacts` · `PUT/DELETE /api/v1/contacts/:cardId` | Optional backup/sync of received cards — only used when the user turns on **Back up received cards**. Idempotent upsert per `(owner, cardId)`; no duplicates. |
| `GET /health` | Liveness + DB check. |

Every `/me` and `/contacts` route requires a bearer token; users can only read/write their own rows.
Rate limits: 10/min/IP on auth routes, 300/min/IP overall. JSON bodies are capped at 64 KB.

## Deploy on the VPS — fully separate from your other apps

The API runs as its own Docker stack (`business-cards`) with **its own PostgreSQL container**.
It does not use or modify your server's existing database, PM2 apps, containers or nginx sites.

| Isolated resource | Name |
|---|---|
| Containers | `bcards-api`, `bcards-db` |
| Data volume | `bcards_pgdata` |
| Networks | `bcards_internal` (database, no internet/host access), `bcards_edge` |
| Host port | `127.0.0.1:4100` by default (localhost only; configurable) |

`deploy/install.sh` **refuses to continue** if the port is already used by anything, or if a
container, network or volume with one of these names already exists and isn't part of this stack.

Requirements on the VPS: Docker Engine with the Compose plugin (`docker compose version`).

```bash
# 1. Put the code anywhere, e.g. its own folder
cd /opt && sudo git clone https://github.com/layobaiju/business-cards.git && cd business-cards/backend

# 2. Install (generates .env with random secrets on first run)
sudo bash deploy/install.sh                 # uses port 4100
# or, if 4100 is taken by another app:
sudo API_PORT=4200 bash deploy/install.sh

# 3. Optional: public HTTPS on its own subdomain (adds a NEW nginx site only; nginx -t checked first)
sudo bash deploy/add-nginx-site.sh cards-api.YOURDOMAIN.com
sudo certbot --nginx -d cards-api.YOURDOMAIN.com
```

Point a DNS A record for the subdomain at the VPS first. If you use a different reverse proxy
(Caddy, Traefik, Hostinger panel), point it at `http://127.0.0.1:<API_PORT>` instead of step 3.
Then set `expo.extra.apiUrl` in `app/app.json` to `https://cards-api.YOURDOMAIN.com`.

| Task | Command |
|---|---|
| Update after `git pull` | `sudo bash deploy/install.sh` (migrations run automatically) |
| Status / logs | `docker compose -p business-cards ps` · `docker compose -p business-cards logs -f api` |
| Backup database | `sudo bash deploy/backup.sh` → `backend/backups/*.sql.gz` |
| Remove (keeps data) | `sudo bash deploy/uninstall.sh` |
| Remove including data | `sudo bash deploy/uninstall.sh --delete-data` |

Secrets live only in `backend/.env` (mode 600, git-ignored).

## Development & tests

```bash
npm install
TEST_DATABASE_URL=postgres://user@127.0.0.1:5432/cards_test npm test   # WARNING: resets that database
DATABASE_URL=... JWT_SECRET=... npm run dev
```

The tests are integration tests against a real PostgreSQL database (auth, token rotation/reuse,
rate limiting, profile ownership, sharing prefs, contact de-duplication and per-user isolation).

## Dependencies

express (HTTP), pg (PostgreSQL), zod (validation), jsonwebtoken (access tokens), @node-rs/argon2
(password hashing), helmet (security headers), express-rate-limit (rate limiting).
