-- Separate mail-relay database; never copy this ledger into POS backups.
-- Provision owners and hashed installation credentials through trusted administration.
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS mail_owners (
 owner_id TEXT PRIMARY KEY NOT NULL,
 email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
 daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 1000)
);
CREATE TABLE IF NOT EXISTS mail_installations (
 installation_id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 owner_revision INTEGER NOT NULL CHECK(owner_revision>0),
 credential_hash TEXT NOT NULL UNIQUE CHECK(length(credential_hash)=64),
 scope TEXT NOT NULL CHECK(scope IN ('verification','notifications')),
 expires_at INTEGER NOT NULL,
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))
);
CREATE TABLE IF NOT EXISTS mail_delivery_ledger (
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 event_key TEXT NOT NULL CHECK(length(event_key)=64),
 installation_id TEXT NOT NULL REFERENCES mail_installations(installation_id),
 owner_revision INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('owner-verification','registration-welcome','invoice','customer-payment','invoice-refund','partial-sales-return','daily-summary')),
 attempt_id TEXT NOT NULL UNIQUE,
 quota_day INTEGER NOT NULL,
 reserved_at INTEGER NOT NULL,
 settled_at INTEGER,
 state TEXT NOT NULL CHECK(state IN ('reserved','accepted','uncertain')),
 PRIMARY KEY(owner_id,event_key),
 CHECK((state='reserved' AND settled_at IS NULL) OR (state<>'reserved' AND settled_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mail_ledger_global_quota ON mail_delivery_ledger(quota_day);
CREATE INDEX IF NOT EXISTS mail_ledger_owner_quota ON mail_delivery_ledger(owner_id,quota_day);
