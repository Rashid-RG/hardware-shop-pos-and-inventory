-- Staging operator authority only. Apply after 0004 in a migration transaction.
-- Approval evidence is a non-secret reference to an independently reviewed record.
CREATE TABLE mail_owner_approvals (
 owner_id TEXT PRIMARY KEY NOT NULL,
 email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 evidence_ref TEXT NOT NULL,
 daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 1000),
 approved_at INTEGER NOT NULL
);
CREATE TRIGGER mail_owner_approval_create
AFTER INSERT ON mail_owner_approvals
BEGIN
 INSERT INTO mail_owners(owner_id,email,revision,enabled,verified,daily_limit)
 VALUES(NEW.owner_id,NEW.email,1,1,0,NEW.daily_limit);
END;
CREATE TRIGGER mail_owner_approval_immutable_update BEFORE UPDATE ON mail_owner_approvals
BEGIN SELECT RAISE(ABORT,'Approval evidence is immutable'); END;
CREATE TRIGGER mail_owner_approval_immutable_delete BEFORE DELETE ON mail_owner_approvals
BEGIN SELECT RAISE(ABORT,'Approval evidence is immutable'); END;

-- Preserve every retired invitation, including its hash, without retaining
-- plaintext bearer secrets. A replacement never changes owner authority.
CREATE TABLE mail_enrollment_retired (
 installation_id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES mail_owners(owner_id),
 owner_revision INTEGER NOT NULL,
 email TEXT NOT NULL,
 invite_hash TEXT NOT NULL UNIQUE CHECK(length(invite_hash)=64),
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 retired_at INTEGER NOT NULL,
 successor_installation_id TEXT NOT NULL UNIQUE
);
CREATE TRIGGER mail_invite_retired_immutable_update BEFORE UPDATE ON mail_enrollment_retired
BEGIN SELECT RAISE(ABORT,'Retired invitation is immutable'); END;
CREATE TRIGGER mail_invite_retired_immutable_delete BEFORE DELETE ON mail_enrollment_retired
BEGIN SELECT RAISE(ABORT,'Retired invitation is immutable'); END;
CREATE TRIGGER mail_invite_no_retired_reuse BEFORE INSERT ON mail_enrollment_invites
WHEN EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=NEW.installation_id OR invite_hash=NEW.invite_hash)
BEGIN SELECT RAISE(ABORT,'Retired invitation cannot be reused'); END;
CREATE TRIGGER mail_invite_replace_expired
BEFORE UPDATE OF invite_hash,installation_id ON mail_enrollment_invites
BEGIN
 SELECT CASE WHEN NOT (
 OLD.redeemed_at IS NULL AND OLD.revoked=0 AND OLD.expires_at<=unixepoch()
 AND NEW.owner_id=OLD.owner_id AND NEW.owner_revision=OLD.owner_revision AND NEW.email=OLD.email COLLATE BINARY
 AND NEW.installation_id<>OLD.installation_id AND NEW.invite_hash<>OLD.invite_hash
 AND NEW.revoked=0 AND NEW.redeemed_at IS NULL AND NEW.credential_hash IS NULL
 AND NEW.issued_at<=unixepoch() AND NEW.expires_at>unixepoch() AND NEW.expires_at-NEW.issued_at=900
 AND EXISTS(SELECT 1 FROM mail_owners o WHERE o.owner_id=OLD.owner_id AND o.revision=OLD.owner_revision AND o.email=OLD.email COLLATE BINARY AND o.enabled=1 AND o.verified=0)
 AND NOT EXISTS(SELECT 1 FROM mail_installations WHERE owner_id=OLD.owner_id)
 AND NOT EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=NEW.installation_id OR invite_hash=NEW.invite_hash)
 ) THEN RAISE(ABORT,'Invitation replacement unavailable') END;
 INSERT INTO mail_enrollment_retired(installation_id,owner_id,owner_revision,email,invite_hash,issued_at,expires_at,retired_at,successor_installation_id)
 VALUES(OLD.installation_id,OLD.owner_id,OLD.owner_revision,OLD.email,OLD.invite_hash,OLD.issued_at,OLD.expires_at,unixepoch(),NEW.installation_id);
END;
