-- Append-only send reservations. A pending request cannot reserve ownership.
CREATE TABLE mail_signup (
 challenge_id TEXT PRIMARY KEY NOT NULL,
 installation_id TEXT NOT NULL,
 bootstrap_hash TEXT NOT NULL CHECK(length(bootstrap_hash)=64),
 mailbox_key TEXT NOT NULL CHECK(length(mailbox_key)=64),
 network_key TEXT NOT NULL CHECK(length(network_key)=64),
 proof TEXT NOT NULL CHECK(length(proof)=64),
 requested_at INTEGER NOT NULL,
 quota_day INTEGER NOT NULL,
 global_limit INTEGER NOT NULL CHECK(global_limit BETWEEN 1 AND 100000),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 confirmed_at INTEGER,
 email TEXT,
 credential_hash TEXT UNIQUE,
 CHECK((confirmed_at IS NULL AND email IS NULL AND credential_hash IS NULL)
    OR (confirmed_at IS NOT NULL AND email IS NOT NULL AND credential_hash IS NOT NULL
        AND length(credential_hash)=64 AND credential_hash<>bootstrap_hash))
);
CREATE INDEX mail_signup_recipient ON mail_signup(mailbox_key,requested_at);
CREATE INDEX mail_signup_network ON mail_signup(network_key,requested_at);
CREATE INDEX mail_signup_device ON mail_signup(installation_id,requested_at);
CREATE INDEX mail_signup_day ON mail_signup(quota_day,requested_at);

-- Count signup reservations against the remaining budget for all existing
-- delivery paths too, including uncertain requests. The last reservation
-- carries the trusted daily ceiling for that UTC day.
CREATE TRIGGER mail_signup_global_budget BEFORE INSERT ON mail_delivery_ledger
WHEN EXISTS(SELECT 1 FROM mail_signup WHERE quota_day=NEW.quota_day)
BEGIN
 SELECT CASE WHEN
  (SELECT count(*) FROM mail_delivery_ledger WHERE quota_day=NEW.quota_day)
  + (SELECT count(*) FROM mail_signup WHERE quota_day=NEW.quota_day)
  >= (SELECT global_limit FROM mail_signup WHERE quota_day=NEW.quota_day ORDER BY requested_at DESC,rowid DESC LIMIT 1)
 THEN RAISE(ABORT,'Daily limit reached') END;
END;

-- Plain INSERTs only. An existing account or conflicting installation aborts
-- the entire confirmation. Verified + verification scope grants status only.
CREATE TRIGGER mail_signup_confirm AFTER UPDATE OF confirmed_at ON mail_signup
WHEN NEW.confirmed_at IS NOT NULL AND OLD.confirmed_at IS NULL
BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM mail_enrollment_invites WHERE installation_id=NEW.installation_id)
  OR EXISTS(SELECT 1 FROM mail_enrollment_retired WHERE installation_id=NEW.installation_id)
  THEN RAISE(ABORT,'Reserved installation') END;
 INSERT INTO mail_owners(owner_id,email,revision,enabled,verified,daily_limit)
 VALUES('self_'||NEW.installation_id,NEW.email,1,1,1,5);
 INSERT INTO mail_installations(installation_id,owner_id,owner_revision,credential_hash,scope,expires_at,revoked)
 VALUES(NEW.installation_id,'self_'||NEW.installation_id,1,NEW.credential_hash,'verification',NEW.confirmed_at+2592000,0);
END;
