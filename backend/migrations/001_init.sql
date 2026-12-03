-- Business Cards API — initial schema (SQLite, built into Node.js; no database server needed).
-- ids are UUID text, timestamps are ISO-8601 UTC text, cards/prefs are JSON text.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));

-- Refresh tokens are stored hashed (SHA-256) and rotated on every use.
CREATE TABLE refresh_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  BLOB NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

-- The user's own digital card. card_id is the stable public id used to de-duplicate contacts.
CREATE TABLE profiles (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  card_id    TEXT NOT NULL UNIQUE,
  card       TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sharing_prefs (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  prefs      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Cards a user received through a mutually approved exchange (only uploaded if they opted in).
CREATE TABLE contacts (
  owner_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id            TEXT NOT NULL,
  card               TEXT NOT NULL,
  first_exchanged_at TEXT NOT NULL,
  last_exchanged_at  TEXT NOT NULL,
  exchange_count     INTEGER NOT NULL DEFAULT 1,
  updated_at         TEXT NOT NULL,
  PRIMARY KEY (owner_id, card_id)
);
