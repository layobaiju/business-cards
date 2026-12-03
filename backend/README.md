# Business Cards API

Standalone Node.js + Express + PostgreSQL service for the proximity business-card app.
It runs as its **own systemd service, Linux user, private Node.js, database and port**, independent of other apps on the VPS.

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

## Deploy on the VPS — separate from your other apps (no Docker)

The install script creates **only** these things, and stops without changing anything if one of
them already exists and wasn't created by it:

| What | Name | Notes |
|---|---|---|
| Linux system user | `bcards` | no login shell, no home; can read the code but not modify it |
| Node.js | `backend/.runtime/node-v22…` | private copy — your system Node, npm and PM2 are not used or changed |
| PostgreSQL database + login | `business_cards` / `bcards_api` | created inside your existing PostgreSQL; other databases, users and `pg_hba.conf` are untouched |
| systemd service | `business-cards-api` | listens on `127.0.0.1:4100` (localhost only; port configurable) |
| Secrets | `backend/.env` | root-only (600), random DB password + JWT secret |

It also checks the port is free (nothing else listening) before installing.

```bash
ssh root@YOUR_VPS
cd /opt && git clone -b claude/zealous-allen-hy81wl https://github.com/layobaiju/business-cards.git
cd /opt/business-cards/backend

bash deploy/install.sh                     # port 4100
API_PORT=4200 bash deploy/install.sh       # if 4100 is taken
bash deploy/install.sh --install-postgres  # only if the server has no PostgreSQL yet (Debian/Ubuntu)

curl http://127.0.0.1:4100/health          # → {"ok":true}
```

Keep the code under `/opt` (not `/root`), so the `bcards` user can read it.

Public HTTPS on its own subdomain (adds a **new** nginx site only; checked with `nginx -t`, rolled back on failure):

```bash
bash deploy/add-nginx-site.sh cards-api.YOURDOMAIN.com
certbot --nginx -d cards-api.YOURDOMAIN.com
```

Point the subdomain's DNS A record at the VPS first. Then set `expo.extra.apiUrl` in `app/app.json`.

| Task | Command |
|---|---|
| Update | `cd /opt/business-cards && git pull && bash backend/deploy/install.sh` (migrations run on start) |
| Status / logs | `systemctl status business-cards-api` · `journalctl -u business-cards-api -f` |
| Backup database | `bash deploy/backup.sh` → `backend/backups/*.sql.gz` |
| Remove (keeps data) | `bash deploy/uninstall.sh` |
| Remove including data | `bash deploy/uninstall.sh --delete-data` |

If PostgreSQL refuses the app's password login, the installer undoes everything it created and prints
the one `pg_hba.conf` line to add — it never edits that file itself.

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
