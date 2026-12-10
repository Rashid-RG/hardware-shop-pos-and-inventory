-- Independent, monotonic customer revocations; never restore from POS backups.
CREATE TABLE IF NOT EXISTS mail_customer_revocations (
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 consent_key TEXT NOT NULL CHECK(length(consent_key)=64 AND consent_key NOT GLOB '*[^0-9a-f]*'),
 revoked_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,consent_key)
);
