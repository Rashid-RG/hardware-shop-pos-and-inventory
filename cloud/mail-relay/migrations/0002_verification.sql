-- One active verification challenge per independently provisioned owner.
-- The OTP is never stored in plaintext. Credential promotion and owner
-- verification must succeed together or the entire statement rolls back.
CREATE TABLE IF NOT EXISTS mail_verification_challenges (
 owner_id TEXT PRIMARY KEY REFERENCES mail_owners(owner_id),
 installation_id TEXT NOT NULL REFERENCES mail_installations(installation_id),
 owner_revision INTEGER NOT NULL,
 challenge_id TEXT NOT NULL UNIQUE,
 digest TEXT NOT NULL CHECK(length(digest)=64),
 requested_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 confirmed_at INTEGER,
 next_credential_hash TEXT CHECK(next_credential_hash IS NULL OR length(next_credential_hash)=64),
 CHECK(expires_at>requested_at),
 CHECK((confirmed_at IS NULL AND next_credential_hash IS NULL) OR (confirmed_at IS NOT NULL AND next_credential_hash IS NOT NULL))
);
CREATE TRIGGER IF NOT EXISTS mail_confirm_verification
AFTER UPDATE OF confirmed_at ON mail_verification_challenges
WHEN OLD.confirmed_at IS NULL AND NEW.confirmed_at IS NOT NULL
BEGIN
 UPDATE mail_installations SET scope='notifications',credential_hash=NEW.next_credential_hash,expires_at=NEW.confirmed_at+2592000
 WHERE installation_id=NEW.installation_id AND owner_id=NEW.owner_id AND owner_revision=NEW.owner_revision
 AND scope='verification' AND revoked=0 AND expires_at>NEW.confirmed_at AND credential_hash<>NEW.next_credential_hash;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Verification installation unavailable') END;
 UPDATE mail_owners SET verified=1 WHERE owner_id=NEW.owner_id AND revision=NEW.owner_revision AND verified=0 AND enabled=1;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Verification owner unavailable') END;
END;
