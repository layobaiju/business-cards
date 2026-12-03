# Business Cards API

Standalone Node.js + Express + PostgreSQL service for the proximity business-card app.
It runs as its **own process (PM2), own port, own database and own nginx server block**, independent of
other apps on the VPS.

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

## Deploy on the VPS (Ubuntu, Node 20+, PostgreSQL 13+, nginx, PM2)

```bash
# 1. Code
cd /var/www && git clone <this repo> business-cards && cd business-cards/backend

# 2. Database (dedicated role + DB) — edit the password in the file first
sudo -u postgres psql -f deploy/setup-db.sql

# 3. Config
cp .env.example .env && nano .env        # set DATABASE_URL, JWT_SECRET (openssl rand -hex 48), PORT

# 4. Build + migrate + run
npm ci && npm run build
set -a && . ./.env && set +a && npm run migrate
pm2 start ecosystem.config.cjs && pm2 save

# 5. nginx + TLS
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/business-cards-api   # edit server_name/port
sudo ln -s /etc/nginx/sites-available/business-cards-api /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d cards-api.YOURDOMAIN.com
```

Then set `expo.extra.apiUrl` in `app/app.json` to `https://cards-api.YOURDOMAIN.com`.

Updating: `git pull && npm ci && npm run build && pm2 restart business-cards-api` (migrations also run automatically on start).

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
