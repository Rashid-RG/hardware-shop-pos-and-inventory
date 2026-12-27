-- Opt-in TEST escrow. The service wrapping key lives outside D1.
CREATE TABLE registered_recovery (
 owner_id TEXT NOT NULL REFERENCES business_owners(owner_id),
 owner_revision INTEGER NOT NULL,
 subject TEXT NOT NULL,
 email TEXT NOT NULL,
 wrapped TEXT NOT NULL,
 last_step INTEGER NOT NULL,
 last_attempt INTEGER,
 window_start INTEGER NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(owner_id,owner_revision)
);
-- Keep the audit receipt independent of scheduled sign-in cleanup.
CREATE TABLE registered_recovery_claims (
 request_id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL,
 owner_revision INTEGER NOT NULL,
 step INTEGER NOT NULL,
 claimed_at INTEGER NOT NULL,
 UNIQUE(owner_id,owner_revision,step)
);
CREATE TRIGGER registered_recovery_consume AFTER INSERT ON registered_recovery_claims
BEGIN
 UPDATE registered_recovery SET last_step=NEW.step
  WHERE owner_id=NEW.owner_id AND owner_revision=NEW.owner_revision AND last_step<NEW.step;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Code unavailable') END;
 UPDATE device_signin_requests SET phase='expired'
  WHERE request_id=NEW.request_id AND phase='pending-approval' AND expires_at>NEW.claimed_at
    AND owner_id=NEW.owner_id AND owner_revision=NEW.owner_revision;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Request unavailable') END;
END;
