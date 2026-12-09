-- Only trusted administration can issue an invitation for a pre-approved owner.
-- One invitation per owner: replacement or recovery requires separate review.
CREATE TABLE IF NOT EXISTS mail_enrollment_invites (
 owner_id TEXT PRIMARY KEY REFERENCES mail_owners(owner_id),
 owner_revision INTEGER NOT NULL,
 email TEXT NOT NULL,
 installation_id TEXT NOT NULL UNIQUE,
 invite_hash TEXT NOT NULL UNIQUE CHECK(length(invite_hash)=64),
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>issued_at),
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
 redeemed_at INTEGER,
 credential_hash TEXT UNIQUE CHECK(credential_hash IS NULL OR length(credential_hash)=64),
 CHECK(redeemed_at IS NULL OR redeemed_at>=issued_at),
 CHECK((redeemed_at IS NULL AND credential_hash IS NULL) OR (redeemed_at IS NOT NULL AND credential_hash IS NOT NULL))
);
CREATE TRIGGER IF NOT EXISTS mail_enrollment_redeem
AFTER UPDATE OF redeemed_at ON mail_enrollment_invites
WHEN OLD.redeemed_at IS NULL AND NEW.redeemed_at IS NOT NULL
BEGIN
 INSERT INTO mail_installations(installation_id,owner_id,owner_revision,credential_hash,scope,expires_at,revoked)
 SELECT NEW.installation_id,o.owner_id,o.revision,NEW.credential_hash,'verification',NEW.redeemed_at+3600,0
 FROM mail_owners o WHERE o.owner_id=NEW.owner_id AND o.revision=NEW.owner_revision
 AND o.email=NEW.email COLLATE BINARY AND o.enabled=1 AND o.verified=0
 AND NEW.revoked=0 AND NEW.redeemed_at<NEW.expires_at
 AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=o.owner_id);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Enrollment unavailable') END;
END;
