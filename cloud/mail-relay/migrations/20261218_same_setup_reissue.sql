-- Staging only. Apply once, atomically, after 0005. Install the guard before
-- removing its predecessor so an incomplete migration fails closed.
CREATE TABLE mail_invite_reissues (
 invite_hash TEXT PRIMARY KEY NOT NULL CHECK(length(invite_hash)=64),
 installation_id TEXT NOT NULL,
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 owner_revision INTEGER NOT NULL,
 email TEXT NOT NULL,
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 retired_at INTEGER NOT NULL,
 successor_hash TEXT NOT NULL UNIQUE CHECK(length(successor_hash)=64)
);
CREATE TRIGGER mail_reissue_no_update BEFORE UPDATE ON mail_invite_reissues
BEGIN SELECT RAISE(ABORT,'Reissue history is immutable'); END;
CREATE TRIGGER mail_reissue_no_delete BEFORE DELETE ON mail_invite_reissues
BEGIN SELECT RAISE(ABORT,'Reissue history is immutable'); END;
CREATE TRIGGER mail_reissue_no_insert_replay BEFORE INSERT ON mail_enrollment_invites
WHEN EXISTS(SELECT 1 FROM mail_invite_reissues WHERE invite_hash=NEW.invite_hash)
BEGIN SELECT RAISE(ABORT,'Retired invitation cannot be reused'); END;

CREATE TRIGGER mail_invite_replace_or_reissue
BEFORE UPDATE OF invite_hash,installation_id ON mail_enrollment_invites
BEGIN
 SELECT CASE WHEN NOT (
  OLD.redeemed_at IS NULL AND OLD.credential_hash IS NULL AND OLD.revoked=0 AND OLD.expires_at<=unixepoch()
  AND NEW.owner_id=OLD.owner_id AND NEW.owner_revision=OLD.owner_revision AND NEW.email=OLD.email COLLATE BINARY
  AND NEW.invite_hash<>OLD.invite_hash AND NEW.revoked=0 AND NEW.redeemed_at IS NULL AND NEW.credential_hash IS NULL
  AND NEW.issued_at<=unixepoch() AND NEW.expires_at>unixepoch() AND NEW.expires_at-NEW.issued_at=900
  AND EXISTS(SELECT 1 FROM mail_owners o WHERE o.owner_id=OLD.owner_id AND o.revision=OLD.owner_revision
   AND o.email=OLD.email COLLATE BINARY AND o.enabled=1 AND o.verified=0
   AND (NEW.installation_id<>OLD.installation_id OR EXISTS(
    SELECT 1 FROM mail_owner_approvals a WHERE a.owner_id=o.owner_id
     AND a.email=o.email COLLATE BINARY AND a.daily_limit=o.daily_limit)))
  AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=OLD.owner_id OR installation_id=NEW.installation_id)
  AND NOT EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=NEW.installation_id OR invite_hash=NEW.invite_hash)
  AND NOT EXISTS(SELECT 1 FROM mail_invite_reissues WHERE invite_hash=NEW.invite_hash)
 ) THEN RAISE(ABORT,'Invitation replacement unavailable') END;

 -- Only a different setup retires the installation ID itself.
 INSERT INTO mail_enrollment_retired(installation_id,owner_id,owner_revision,email,invite_hash,issued_at,expires_at,retired_at,successor_installation_id)
 SELECT OLD.installation_id,OLD.owner_id,OLD.owner_revision,OLD.email,OLD.invite_hash,OLD.issued_at,OLD.expires_at,unixepoch(),NEW.installation_id
 WHERE NEW.installation_id<>OLD.installation_id;
 INSERT INTO mail_invite_reissues(invite_hash,installation_id,owner_id,owner_revision,email,issued_at,expires_at,retired_at,successor_hash)
 SELECT OLD.invite_hash,OLD.installation_id,OLD.owner_id,OLD.owner_revision,OLD.email,OLD.issued_at,OLD.expires_at,unixepoch(),NEW.invite_hash
 WHERE NEW.installation_id=OLD.installation_id;
END;
DROP TRIGGER mail_invite_replace_expired;
