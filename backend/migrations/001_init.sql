-- Business Cards API — initial schema (PostgreSQL 13+; gen_random_uuid() is built in).

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));

-- Refresh tokens are stored hashed (SHA-256) and rotated on every use.
CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

-- The user's own digital card. card_id is the stable public id used to de-duplicate contacts.
CREATE TABLE profiles (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  card_id    uuid NOT NULL UNIQUE,
  card       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sharing_prefs (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  prefs      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Cards a user received through a mutually approved exchange (only uploaded if they opted in).
CREATE TABLE contacts (
  owner_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id            uuid NOT NULL,
  card               jsonb NOT NULL,
  first_exchanged_at timestamptz NOT NULL,
  last_exchanged_at  timestamptz NOT NULL,
  exchange_count     integer NOT NULL DEFAULT 1,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, card_id)
);
