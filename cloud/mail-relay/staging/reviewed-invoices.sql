-- Apply only to the TEST mail relay after the shared migrations.
-- The original owner retains the ledger. A consumed, OTP-confirmed move
-- identifies the successor, never an invoice grant.
CREATE VIEW mail_reviewed_invoice_source AS
 SELECT m.target_id, m.owner_id, m.owner_revision, m.consumed_at
 FROM mail_owner_move m
 JOIN mail_installations old ON old.installation_id=m.source_id
  AND old.owner_id=m.owner_id AND old.owner_revision=m.owner_revision
  AND old.scope='verification' AND old.revoked=1
 JOIN mail_installations cur ON cur.installation_id=m.target_id
  AND cur.owner_id=m.owner_id AND cur.owner_revision=m.owner_revision
  AND cur.scope='verification' AND cur.revoked=0
 JOIN mail_owners o ON o.owner_id=m.owner_id AND o.revision=m.owner_revision
  AND o.enabled=1 AND o.verified=1
 JOIN mail_signup s ON s.installation_id=m.target_id AND s.credential_hash=cur.credential_hash
  AND s.email=o.email COLLATE BINARY AND s.confirmed_at=m.consumed_at
 WHERE m.cancelled=0 AND m.approved_at<=s.requested_at AND s.requested_at<=m.consumed_at
  AND m.consumed_at<m.expires_at AND substr(m.owner_id,1,5)='self_'
  AND NOT EXISTS (SELECT 1 FROM mail_installations x WHERE x.owner_id=m.owner_id
   AND x.scope='verification' AND x.revoked=0 AND x.installation_id<>m.target_id);
DROP TRIGGER mail_invoice_authorize;
CREATE TRIGGER mail_invoice_authorize AFTER UPDATE OF approved_at ON mail_invoice_review
WHEN OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL
BEGIN
 INSERT INTO mail_installations(installation_id,owner_id,owner_revision,credential_hash,scope,expires_at,revoked)
 SELECT NEW.device_id,i.owner_id,i.owner_revision,NEW.secret_hash,'notifications',NEW.approved_at+2592000,0
 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
 JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash
 WHERE i.installation_id=NEW.source_id AND i.scope='verification' AND (i.owner_id='self_'||i.installation_id OR EXISTS(
  SELECT 1 FROM mail_reviewed_invoice_source mv WHERE mv.target_id=i.installation_id
  AND mv.owner_id=i.owner_id AND mv.owner_revision=i.owner_revision AND mv.consumed_at<=NEW.requested_at))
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
 UPDATE mail_installations SET revoked=1 WHERE installation_id=NEW.device_id AND owner_id=(SELECT owner_id FROM mail_installations WHERE installation_id=NEW.source_id);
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
 AND i.scope='verification' AND i.revoked=0 AND i.expires_at>unixepoch() AND (i.owner_id='self_'||i.installation_id OR EXISTS(
  SELECT 1 FROM mail_reviewed_invoice_source mv WHERE mv.target_id=i.installation_id
  AND mv.owner_id=i.owner_id AND mv.owner_revision=i.owner_revision AND mv.consumed_at<=r.requested_at))
 AND NOT EXISTS(SELECT 1 FROM mail_customer_revocations v WHERE v.owner_id=a.owner_id AND v.consent_key=a.consent_key);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Invoice permission unavailable') END;
END;
