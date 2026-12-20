-- Replacement is a separate support decision, never an automatic consequence
-- of knowing a mailbox. No public endpoint can insert or change an approval.
CREATE TABLE mail_owner_move (
 target_id TEXT PRIMARY KEY NOT NULL,
 source_id TEXT NOT NULL REFERENCES mail_installations(installation_id),
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 owner_revision INTEGER NOT NULL,
 approved_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>approved_at AND expires_at<=approved_at+3600),
 evidence_ref TEXT NOT NULL UNIQUE CHECK(length(trim(evidence_ref))>=8),
 cancelled INTEGER NOT NULL DEFAULT 0 CHECK(cancelled IN (0,1)),
 consumed_at INTEGER,
 CHECK(source_id<>target_id)
);
CREATE VIEW mail_owner_move_ready AS
 SELECT m.*,o.email FROM mail_owner_move m
 JOIN mail_installations i ON i.installation_id=m.source_id AND i.owner_id=m.owner_id AND i.owner_revision=m.owner_revision
 JOIN mail_owners o ON o.owner_id=i.owner_id AND o.revision=i.owner_revision
 JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash AND s.email=o.email COLLATE BINARY
 WHERE i.scope='verification' AND i.revoked=0 AND o.enabled=1 AND o.verified=1 AND s.confirmed_at IS NOT NULL
 AND substr(i.owner_id,1,5)='self_' AND m.cancelled=0 AND m.consumed_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM mail_installations other WHERE other.owner_id=m.owner_id AND other.scope='verification' AND other.revoked=0 AND other.installation_id<>m.source_id);
-- Preserve the original owner and ledger IDs. A replacement only gets an
-- owner proof. Never carry over approvals for sending financial documents.
DROP TRIGGER mail_signup_confirm;
CREATE TRIGGER mail_signup_confirm AFTER UPDATE OF confirmed_at ON mail_signup
WHEN NEW.confirmed_at IS NOT NULL AND OLD.confirmed_at IS NULL
BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM mail_enrollment_invites WHERE installation_id=NEW.installation_id)
  OR EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=NEW.installation_id)
  THEN RAISE(ABORT,'Reserved installation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM mail_owners WHERE email=NEW.email)
   AND NOT EXISTS(SELECT 1 FROM mail_owner_move_ready WHERE target_id=NEW.installation_id
    AND email=NEW.email COLLATE BINARY AND approved_at<=NEW.requested_at AND expires_at>NEW.confirmed_at)
   THEN RAISE(ABORT,'Replacement review required') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM mail_owner_move WHERE target_id=NEW.installation_id)
   AND NOT EXISTS(SELECT 1 FROM mail_owner_move_ready WHERE target_id=NEW.installation_id
    AND email=NEW.email COLLATE BINARY AND approved_at<=NEW.requested_at AND expires_at>NEW.confirmed_at)
   THEN RAISE(ABORT,'Reserved replacement') END;
 UPDATE mail_owner_move SET consumed_at=NEW.confirmed_at WHERE target_id=NEW.installation_id;
 UPDATE mail_invoice_review SET revoked=1 WHERE source_id IN
  (SELECT source_id FROM mail_owner_move WHERE target_id=NEW.installation_id);
 UPDATE mail_installations SET revoked=1 WHERE installation_id IN
  (SELECT source_id FROM mail_owner_move WHERE target_id=NEW.installation_id);
 INSERT INTO mail_owners(owner_id,email,revision,enabled,verified,daily_limit)
 SELECT 'self_'||NEW.installation_id,NEW.email,1,1,1,5
 WHERE NOT EXISTS(SELECT 1 FROM mail_owner_move WHERE target_id=NEW.installation_id);
 INSERT INTO mail_installations(installation_id,owner_id,owner_revision,credential_hash,scope,expires_at,revoked)
 SELECT NEW.installation_id,o.owner_id,o.revision,NEW.credential_hash,'verification',NEW.confirmed_at+2592000,0
 FROM mail_owners o WHERE o.email=NEW.email COLLATE BINARY AND o.enabled=1 AND o.verified=1;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Confirmation unavailable') END;
END;
CREATE TRIGGER mail_moved_proof_rotation AFTER UPDATE OF credential_hash ON mail_installations
WHEN OLD.scope='verification' AND NEW.scope='verification' AND NEW.credential_hash<>OLD.credential_hash
 AND OLD.owner_id<>'self_'||OLD.installation_id AND EXISTS(SELECT 1 FROM mail_owner_move
  WHERE target_id=OLD.installation_id AND owner_id=OLD.owner_id AND consumed_at IS NOT NULL)
BEGIN
 UPDATE mail_signup SET credential_hash=NEW.credential_hash
 WHERE installation_id=OLD.installation_id AND credential_hash=OLD.credential_hash AND confirmed_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Missing replacement proof') END;
END;
