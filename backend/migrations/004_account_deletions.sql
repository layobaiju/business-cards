-- Feedback recorded when a user deletes their account (no personal data kept beyond a masked email).
CREATE TABLE account_deletions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  deleted_at       TEXT NOT NULL,
  reason           TEXT NOT NULL,
  comment          TEXT,
  email_masked     TEXT,
  signed_up_at     TEXT,
  account_age_days INTEGER,
  contacts_count   INTEGER,
  created_by       TEXT,
  platform         TEXT,
  app_version      TEXT
);
CREATE INDEX account_deletions_at_idx ON account_deletions (deleted_at);
