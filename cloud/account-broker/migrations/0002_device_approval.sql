-- Provision enrollment invitations through a trusted administrative channel.
-- Only their SHA-256 hashes are retained; never store the plaintext code.
CREATE TABLE owner_enrollment_invites (
  invite_hash TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
ALTER TABLE device_signin_requests ADD COLUMN enrollment_hash TEXT REFERENCES owner_enrollment_invites(invite_hash);
CREATE TABLE owner_enrollment_claims (
  invite_hash TEXT PRIMARY KEY REFERENCES owner_enrollment_invites(invite_hash),
  request_id TEXT NOT NULL UNIQUE REFERENCES device_signin_requests(request_id) ON DELETE RESTRICT,
  google_subject TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL COLLATE NOCASE,
  claimed_at INTEGER NOT NULL
);
-- One atomic INSERT creates the owner and consumes the invitation. A unique
-- subject/email collision rolls back the entire statement, not an existing owner.
CREATE TRIGGER claim_business_owner AFTER INSERT ON owner_enrollment_claims
BEGIN
  INSERT INTO business_owners(owner_id,google_subject,email)
    SELECT i.owner_id,NEW.google_subject,i.email FROM owner_enrollment_invites i
    JOIN device_signin_requests r ON r.request_id=NEW.request_id AND r.enrollment_hash=i.invite_hash
    WHERE i.invite_hash=NEW.invite_hash AND i.consumed_at IS NULL AND i.expires_at>NEW.claimed_at
      AND r.phase='exchanging' AND r.expires_at>NEW.claimed_at AND i.email=NEW.email;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Enrollment unavailable') END;
  UPDATE owner_enrollment_invites SET consumed_at=NEW.claimed_at WHERE invite_hash=NEW.invite_hash;
END;
CREATE TABLE device_approval_codes (
  approval_hash TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL REFERENCES business_owners(owner_id),
  owner_revision INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE TABLE authorized_devices (
  device_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL REFERENCES business_owners(owner_id),
  owner_revision INTEGER NOT NULL,
  credential_hash TEXT NOT NULL UNIQUE,
  approval_hash TEXT NOT NULL UNIQUE REFERENCES device_approval_codes(approval_hash),
  authorized_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  CHECK(expires_at>authorized_at)
);
CREATE TRIGGER consume_device_approval AFTER INSERT ON authorized_devices
BEGIN
  UPDATE device_approval_codes SET consumed_at=NEW.authorized_at
    WHERE approval_hash=NEW.approval_hash AND request_id=NEW.request_id
      AND owner_id=NEW.owner_id AND owner_revision=NEW.owner_revision
      AND consumed_at IS NULL AND expires_at>NEW.authorized_at;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Device approval unavailable') END;
END;
CREATE INDEX authorized_devices_owner ON authorized_devices(owner_id,owner_revision);
