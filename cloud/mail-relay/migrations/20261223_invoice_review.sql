-- TEST only. No HTTP route can set the independent review fields.
CREATE TABLE mail_invoice_review(
 source_id TEXT PRIMARY KEY NOT NULL REFERENCES mail_installations(installation_id),
 device_id TEXT NOT NULL UNIQUE CHECK(device_id<>source_id),
 secret_hash TEXT NOT NULL UNIQUE CHECK(length(secret_hash)=64),
 owner_revision INTEGER NOT NULL,
 requested_at INTEGER NOT NULL,
 approval_ref TEXT,
 approved_at INTEGER,
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
 CHECK((approval_ref IS NULL AND approved_at IS NULL) OR
  (approval_ref IS NOT NULL AND length(trim(approval_ref))>=8 AND approved_at IS NOT NULL
   AND approved_at>=requested_at AND approved_at<requested_at+604800))
);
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
CREATE TRIGGER mail_invoice_revoke AFTER UPDATE OF revoked ON mail_invoice_review
WHEN NEW.revoked=1
BEGIN
 UPDATE mail_installations SET revoked=1 WHERE installation_id=NEW.device_id AND owner_id='self_'||NEW.source_id;
END;
