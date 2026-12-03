-- Sign-up with name + email + phone + password; sign-in with email or phone.
ALTER TABLE users ADD COLUMN phone TEXT;            -- normalized, e.g. +919876543210
ALTER TABLE users ADD COLUMN created_by TEXT NOT NULL DEFAULT 'self';  -- 'self' | 'admin'
CREATE UNIQUE INDEX users_phone_idx ON users (phone) WHERE phone IS NOT NULL;
