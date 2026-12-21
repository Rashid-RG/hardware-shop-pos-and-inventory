-- TEST. Never infer a grant from previously verified mailboxes.
CREATE TABLE mail_invoice_mailbox_requests(
 challenge_id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 device_id TEXT NOT NULL REFERENCES mail_installations(installation_id),
 owner_revision INTEGER NOT NULL, shop_id TEXT NOT NULL, customer_id TEXT NOT NULL,
 preference_revision TEXT NOT NULL, consent_key TEXT NOT NULL CHECK(length(consent_key)=64),
 address_key TEXT NOT NULL CHECK(length(address_key)=64), requested_at INTEGER NOT NULL
);
CREATE INDEX invoice_address_cooldown ON mail_invoice_mailbox_requests(address_key,requested_at);
CREATE INDEX invoice_customer_cooldown ON mail_invoice_mailbox_requests(owner_id,shop_id,customer_id,requested_at);
-- This runs in the OTP verification statement. A conflicting grant or lost
-- business authorization rolls the whole verification back.
CREATE TRIGGER mail_invoice_mailbox_confirm AFTER UPDATE OF verified_at ON mail_customer_approvals
WHEN NEW.verified_at IS NOT NULL AND OLD.verified_at IS NULL AND OLD.digest IS NOT NULL
 AND EXISTS(SELECT 1 FROM mail_invoice_mailbox_requests WHERE challenge_id=NEW.challenge_id)
BEGIN
 INSERT INTO mail_customer_financial_grants(owner_id,owner_revision,shop_id,customer_id,preference_revision,kind,enabled)
 SELECT a.owner_id,a.owner_revision,a.shop_id,a.customer_id,a.preference_revision,'customer-invoice',1
 FROM mail_invoice_mailbox_requests a
 JOIN mail_invoice_review r ON r.device_id=a.device_id AND r.owner_revision=a.owner_revision
 JOIN mail_installations i ON i.installation_id=r.source_id AND i.owner_id=a.owner_id AND i.owner_revision=a.owner_revision
 WHERE a.challenge_id=NEW.challenge_id AND a.owner_id=NEW.owner_id AND a.owner_revision=NEW.owner_revision
 AND a.device_id=NEW.challenge_installation_id AND a.shop_id=NEW.shop_id AND a.customer_id=NEW.customer_id
 AND a.preference_revision=NEW.preference_revision AND a.requested_at=NEW.requested_at
 AND NEW.email=OLD.email AND NEW.enabled=1 AND NEW.digest IS NULL AND NEW.attempts<=5
 AND NEW.verified_at<NEW.expires_at AND r.revoked=0 AND r.approved_at<=unixepoch()
 AND i.scope='verification' AND i.revoked=0 AND i.expires_at>unixepoch() AND i.owner_id='self_'||i.installation_id
 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations v WHERE v.owner_id=a.owner_id AND v.consent_key=a.consent_key);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Invoice permission unavailable') END;
END;
