# Business Cards API

Standalone Node.js + Express service for the proximity business-card app.
It runs as its **own systemd service, Linux user, private Node.js, data file and port**, independent of other apps on the VPS.

The BLE card exchange itself happens **directly between phones** and works offline; this API is only used for:

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/auth/register` · `login` · `refresh` · `logout` | Sign-up with name, email, phone and password (one account per email and per phone; password: 8+ chars with upper, lower, number, symbol). Sign-in with email **or** phone. Argon2id hashes, 15-min JWT access tokens, rotating refresh tokens (stored hashed; reuse revokes all sessions). |
| `GET/PUT /api/v1/me/profile` | The user's own card (validated server-side; `cardId` is immutable and unique). |
| `GET/PUT /api/v1/me/sharing` | Default sharing preferences. |
| `GET /api/v1/contacts` · `PUT/DELETE /api/v1/contacts/:cardId` | Optional backup/sync of received cards — only used when the user turns on **Back up received cards**. Idempotent upsert per `(owner, cardId)`; no duplicates. |
| `POST /api/v1/auth/google` | Google sign-in: verifies the Google ID token (issuer, audience = `GOOGLE_CLIENT_IDS`, verified email). Creates the account on first use; links to an existing email account with the same address. |
| `GET /api/v1/me/entitlement` | Access status: `free` (billing off), `trial`, `subscribed` or `expired`. |
| `GET/PUT /api/v1/me/public-card` | Turn the user's public web link on/off, choose fields, or issue a new link. |
| `POST /api/v1/installs` · `POST /api/v1/errors` | App installs and bug reports for the admin panel (no card contents). |
| `GET /c/:slug` · `/c/:slug.vcf` | Public card page and "Save contact" vCard for people without the app (`noindex`, unguessable link). |
| `/admin` | Admin website (browser only, see below). |
| `GET /health` | Liveness + DB check. |

Every `/me` and `/contacts` route requires a bearer token; users can only read/write their own rows.
Rate limits: 10/min/IP on auth routes, 300/min/IP overall. JSON bodies are capped at 64 KB.

## Admin panel — https://cards.dofida.in/admin

A website only (not part of the mobile app). Pages: **Overview** (users, installs, open bugs, sign-ups per day),
**Users** (who signed up, email/phone, devices, free-period end; **create a user by hand** with their card, reset a password, set a custom free date or disable an account),
**Installs** (every phone that opened the app, signed in or not), **Bugs** (app crashes, failed exchanges and server
errors grouped by cause, with device/version/user, notes and resolve/ignore; resolved bugs reopen if they recur) and
**Free period & billing**.

Admin logins are separate from app accounts and are created on the server only — the password is typed
into the terminal and stored as an Argon2id hash, never in the code or in git:

```bash
cd /opt/business-cards/backend
bash deploy/admin.sh create admin@example.com      # asks for the password twice (hidden)
bash deploy/admin.sh set-password admin@example.com
bash deploy/admin.sh list
```

Security: HttpOnly + Secure + SameSite=Strict session cookie (12 h), sessions stored hashed, 10 login attempts
per 15 min per IP, cross-site writes blocked (custom header + Origin check), `noindex`, app tokens never grant admin access.

## Free now, subscription later

Billing is **off**: everyone uses the app free. Each user still has a free period (`free_days`, default 365, counted
from sign-up; per-user override in the admin panel). When paid plans launch: add Google Play Billing to the app
(digital subscriptions in a Play Store app must use it), record purchases in the `subscriptions` table after
verifying them with the Google Play Developer API, then switch **Billing** on in the admin panel. Users past their
free period without an active subscription then see the plans screen instead of Connect; their saved cards stay.

## Google sign-in setup

1. Google Cloud Console → APIs & Services → Credentials → create an OAuth client of type **Web application**
   (its ID goes into `GOOGLE_CLIENT_IDS` on the server and `extra.googleWebClientId` in `app/app.json`).
2. Create an OAuth client of type **Android** with package `com.businesscards.app` and the SHA-1 of the app's signing
   key (`eas credentials` shows it). Add a second Android client for the Play Store's app-signing key later.
3. On the server: `bash deploy/set-env.sh GOOGLE_CLIENT_IDS <web-client-id>`.

## Deploy on the VPS — separate from your other apps (no Docker)

The install script creates **only** these things, and stops without changing anything if one of
them already exists and wasn't created by it:

| What | Name | Notes |
|---|---|---|
| Linux system user | `bcards` | no login shell, no home; can read the code but not modify it |
| Node.js | `backend/.runtime/node-v22…` | private copy — your system Node, npm and PM2 are not used or changed |
| Data | `backend/data/business-cards.db` | one SQLite file, built into Node.js — **no database server is installed or used** |
| systemd service | `business-cards-api` | listens on `127.0.0.1:4100` (localhost only; port configurable) |
| Secrets | `backend/.env` | root-only (600), random JWT secret |

It also checks the port is free (nothing else listening) before installing.

```bash
ssh root@YOUR_VPS
cd /opt && git clone -b claude/zealous-allen-hy81wl https://github.com/layobaiju/business-cards.git
cd /opt/business-cards/backend

bash deploy/install.sh                     # port 4100
API_PORT=4200 bash deploy/install.sh       # if 4100 is taken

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
| Change a setting | `bash deploy/set-env.sh GOOGLE_CLIENT_IDS <id>` (also `APP_DOWNLOAD_URL`, `PUBLIC_BASE_URL`) |
| Status / logs | `systemctl status business-cards-api` · `journalctl -u business-cards-api -f` |
| Backup data | `bash deploy/backup.sh` → `backend/backups/*.db.gz` (safe while running) |
| Remove (keeps data) | `bash deploy/uninstall.sh` |
| Remove including data | `bash deploy/uninstall.sh --delete-data` |

## Development & tests

```bash
npm install
npm test                                   # uses an in-memory database
JWT_SECRET=$(openssl rand -hex 32) npm run dev   # data in ./data/business-cards.db
```

The tests are integration tests against a real (in-memory) SQLite database (auth, token rotation/reuse,
rate limiting, profile ownership, sharing prefs, contact de-duplication and per-user isolation).

## Dependencies

express (HTTP), node:sqlite (built-in storage), zod (validation), jsonwebtoken (access tokens), @node-rs/argon2
(password hashing), helmet (security headers), express-rate-limit (rate limiting).
