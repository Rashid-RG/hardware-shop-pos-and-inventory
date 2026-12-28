-- Separate owner-only TEST credential. An invoice device never becomes an owner sender.
CREATE TABLE IF NOT EXISTS mail_owner_notices (
 source_id TEXT PRIMARY KEY REFERENCES mail_installations(installation_id),
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 owner_revision INTEGER NOT NULL,
 token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64),
 approved_at INTEGER NOT NULL,
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))
);
