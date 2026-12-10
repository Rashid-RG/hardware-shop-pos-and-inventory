-- Customer reminder delivery: preserve all existing owner and global quota evidence.
-- Apply in the hosting migration transaction, never as independent live statements.
CREATE TABLE mail_delivery_ledger_customer_reminder (
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 event_key TEXT NOT NULL CHECK(length(event_key)=64),
 installation_id TEXT NOT NULL REFERENCES mail_installations(installation_id),
 owner_revision INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('owner-verification','password-recovery','registration-welcome','invoice','customer-payment','invoice-refund','partial-sales-return','supplier-payment','purchase-order-created','daily-summary','customer-mailbox-verification','customer-invoice','customer-payment-receipt','customer-registration','customer-quotation','customer-cheque-status','customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder')),
 attempt_id TEXT NOT NULL UNIQUE,
 quota_day INTEGER NOT NULL,
 reserved_at INTEGER NOT NULL,
 settled_at INTEGER,
 state TEXT NOT NULL CHECK(state IN ('reserved','accepted','uncertain')),
 PRIMARY KEY(owner_id,event_key),
 CHECK((state='reserved' AND settled_at IS NULL) OR (state<>'reserved' AND settled_at IS NOT NULL))
);
INSERT INTO mail_delivery_ledger_customer_reminder(owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,settled_at,state)
 SELECT owner_id,event_key,installation_id,owner_revision,kind,attempt_id,quota_day,reserved_at,settled_at,state FROM mail_delivery_ledger;
DROP TABLE mail_delivery_ledger;
ALTER TABLE mail_delivery_ledger_customer_reminder RENAME TO mail_delivery_ledger;
CREATE INDEX mail_ledger_global_quota ON mail_delivery_ledger(quota_day);
CREATE INDEX mail_ledger_owner_quota ON mail_delivery_ledger(owner_id,quota_day);
CREATE INDEX mail_ledger_recovery_cooldown ON mail_delivery_ledger(owner_id,kind,reserved_at);


-- Preserve all existing grants; do not grant reminders automatically.
CREATE TABLE mail_customer_reminder_grants_new (
 owner_id TEXT NOT NULL, shop_id TEXT NOT NULL, customer_id TEXT NOT NULL,
 owner_revision INTEGER NOT NULL CHECK(owner_revision>0),
 preference_revision TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('customer-invoice','customer-payment-receipt','customer-registration','customer-quotation','customer-cheque-status','customer-upcoming-reminder','customer-due-reminder','customer-overdue-reminder')),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 PRIMARY KEY(owner_id,shop_id,customer_id,kind),
 FOREIGN KEY(owner_id,shop_id,customer_id) REFERENCES mail_customer_approvals(owner_id,shop_id,customer_id)
);

INSERT INTO mail_customer_reminder_grants_new(owner_id,shop_id,customer_id,owner_revision,preference_revision,kind,enabled) SELECT owner_id,shop_id,customer_id,owner_revision,preference_revision,kind,enabled FROM mail_customer_financial_grants;
DROP TABLE mail_customer_financial_grants;
ALTER TABLE mail_customer_reminder_grants_new RENAME TO mail_customer_financial_grants;

-- Trusted operator policy; never auto-provision from restored POS preferences.
-- Missing policy uses a conservative 30-day hosted interval.
CREATE TABLE mail_customer_reminder_policy (
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 shop_id TEXT NOT NULL,
 customer_id TEXT NOT NULL,
 overdue_days INTEGER NOT NULL CHECK(overdue_days IN (3,7,14,30)),
 PRIMARY KEY(owner_id,shop_id,customer_id)
);
