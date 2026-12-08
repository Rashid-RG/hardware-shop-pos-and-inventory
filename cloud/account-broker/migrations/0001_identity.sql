-- Owner bindings are provisioned by a trusted enrollment process only.
-- No public endpoint may insert or replace an owner by email alone.
CREATE TABLE IF NOT EXISTS business_owners (
  owner_id TEXT PRIMARY KEY NOT NULL,
  google_subject TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS device_signin_requests (
  request_id TEXT PRIMARY KEY NOT NULL,
  device_challenge TEXT NOT NULL UNIQUE,
  state_hash TEXT NOT NULL UNIQUE,
  nonce TEXT NOT NULL,
  pkce_verifier TEXT NOT NULL,
  browser_hash TEXT,
  phase TEXT NOT NULL CHECK(phase IN ('created','browser','exchanging','pending-approval','denied','expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  owner_id TEXT REFERENCES business_owners(owner_id),
  owner_revision INTEGER,
  CHECK(expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS device_signin_expiry ON device_signin_requests(expires_at);
