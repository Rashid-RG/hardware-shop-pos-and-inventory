DROP TRIGGER mail_invoice_authorize;
CREATE TRIGGER mail_invoice_authorize AFTER UPDATE OF approved_at ON mail_invoice_review
WHEN OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL
BEGIN
 INSERT INTO mail_installations(installation_id,owner_id,owner_revision,credential_hash,scope,expires_at,revoked)
 SELECT NEW.device_id,i.owner_id,i.owner_revision,NEW.secret_hash,'notifications',NEW.approved_at+2592000,0
 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
 JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash
 WHERE i.installation_id=NEW.source_id AND i.scope='verification' AND i.owner_id='self_'||i.installation_id
 AND i.owner_revision=NEW.owner_revision AND o.verified=1 AND o.enabled=1 AND i.revoked=0 AND NEW.revoked=0
 AND s.email=o.email COLLATE BINARY AND i.expires_at>NEW.approved_at
 AND NOT EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=NEW.device_id)
 AND NOT EXISTS(SELECT 1 FROM mail_enrollment_invites WHERE installation_id=NEW.device_id);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Owner review required') END;
END;
DROP TRIGGER mail_invoice_revoke;
CREATE TRIGGER mail_invoice_revoke AFTER UPDATE OF revoked ON mail_invoice_review
WHEN NEW.revoked=1
BEGIN
 UPDATE mail_installations SET revoked=1 WHERE installation_id=NEW.device_id AND owner_id='self_'||NEW.source_id;
END;
DROP TRIGGER mail_invoice_mailbox_confirm;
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
DROP VIEW mail_reviewed_invoice_source;
