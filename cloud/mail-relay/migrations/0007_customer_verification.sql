-- Customer mailbox verification: preserve all existing owner and global quota evidence.
-- Apply in the hosting migration transaction, never as independent live statements.
CREATE TABLE mail_delivery_ledger_customer (
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 event_key TEXT NOT NULL CHECK(length(event_key)=64),
 installation_id TEXT NOT NULL REFERENCES mail_installations(installation_id),
 owner_revision INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('owner-verification','password-recovery','registration-welcome','invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary','customer-mailbox-verification')),
 attempt_id TEXT NOT NULL UNIQUE,
 quota_day INTEGER NOT NULL,
 reserved_at INTEGER NOT NULL,
 settled_at INTEGER,
 state TEXT NOT NULL CHECK(state IN ('reserved','accepted','uncertain')),
 PRIMARY KEY(owner_id,event_key),
 CHECK((state='reserved' AND settled_at IS NULL) OR (state<>'reserved' AND settled_at IS NOT NULL))
);
INSERT INTO mail_delivery_ledger_customer(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,settled_at,state)
 SELECT owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,settled_at,state FROM mail_delivery_ledger;
DROP TABLE mail_delivery_ledger;
ALTER TABLE mail_delivery_ledger_customer RENAME TO mail_delivery_ledger;
CREATE INDEX mail_ledger_global_quota ON mail_delivery_ledger(quota_day);
CREATE INDEX mail_ledger_owner_quota ON mail_delivery_ledger(owner_id,quota_day);
CREATE INDEX mail_ledger_recovery_cooldown ON mail_delivery_ledger(owner_id,kind,reserved_at);

-- Trusted operator provisions an exact reviewed address and consent revision.
-- Never import approvals from a restored POS backup.
CREATE TABLE mail_customer_approvals (
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 owner_revision INTEGER NOT NULL CHECK(owner_revision>0),
 shop_id TEXT NOT NULL, customer_id TEXT NOT NULL, preference_revision TEXT NOT NULL,
 email TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 challenge_id TEXT UNIQUE, challenge_installation_id TEXT REFERENCES mail_installations(installation_id),
 digest TEXT, requested_at INTEGER, expires_at INTEGER,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 verified_at INTEGER,
 PRIMARY KEY(owner_id,shop_id,customer_id),
 CHECK(verified_at IS NULL OR digest IS NULL),
 CHECK(digest IS NULL OR length(digest)=64)
);
