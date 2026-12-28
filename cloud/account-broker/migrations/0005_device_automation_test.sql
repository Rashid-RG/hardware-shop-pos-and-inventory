-- Dedicated TEST broker only. A signed Google callback can queue a request,
-- but has no permission to add a row to reviewed_first_devices.
ALTER TABLE device_signin_requests ADD COLUMN setup_email TEXT;
ALTER TABLE device_signin_requests ADD COLUMN setup_subject TEXT;
CREATE TABLE reviewed_first_devices (
 request_id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT UNIQUE NOT NULL CHECK(length(owner_id) BETWEEN 1 AND 128 AND owner_id NOT GLOB '*[^A-Za-z0-9_-]*'),
 device_id TEXT UNIQUE NOT NULL CHECK(length(device_id)=36 AND length(replace(device_id,'-',''))=32
   AND device_id NOT GLOB '*[^a-f0-9-]*' AND device_id GLOB '????????-????-4???-[89ab]???-????????????'),
 reviewed_at INTEGER NOT NULL
);
CREATE TABLE test_renewal_permits (
 device_id TEXT PRIMARY KEY REFERENCES authorized_devices(device_id),
 owner_id TEXT NOT NULL, owner_revision INTEGER NOT NULL,
 valid_until INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1))
);
CREATE TABLE test_device_renewals (
 receipt_id TEXT PRIMARY KEY NOT NULL,
 device_id TEXT NOT NULL REFERENCES authorized_devices(device_id),
 previous_expiry INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 renewed_at INTEGER NOT NULL,
 UNIQUE(device_id,previous_expiry)
);
-- A new registration cannot displace or re-enable any existing owner. Any
-- conflict rolls back the approval, account, device and renewal permission.
CREATE TRIGGER consume_reviewed_first_device AFTER INSERT ON reviewed_first_devices
BEGIN
 INSERT INTO business_owners(owner_id,google_subject,email)
 SELECT NEW.owner_id,r.setup_subject,r.setup_email FROM device_signin_requests r
 WHERE r.request_id=NEW.request_id AND r.phase='pending-approval'
 AND r.owner_id IS NULL AND r.enrollment_hash IS NULL
 AND r.setup_subject IS NOT NULL AND r.setup_email IS NOT NULL
 AND r.created_at<=NEW.reviewed_at AND r.expires_at>NEW.reviewed_at
 AND NOT EXISTS (SELECT 1 FROM owner_enrollment_invites i
   WHERE i.owner_id=NEW.owner_id OR i.email=r.setup_email);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Setup unavailable') END;
 UPDATE device_signin_requests SET owner_id=NEW.owner_id,owner_revision=1
 WHERE request_id=NEW.request_id;
 -- No usable approval code is generated. This internal receipt is consumed
 -- immediately by the normal authorized_devices trigger.
 INSERT INTO device_approval_codes(approval_hash,request_id,owner_id,owner_revision,expires_at)
 VALUES('review:'||NEW.request_id,NEW.request_id,NEW.owner_id,1,NEW.reviewed_at+1);
 INSERT INTO authorized_devices(device_id,request_id,owner_id,owner_revision,credential_hash,approval_hash,authorized_at,expires_at)
 SELECT NEW.device_id,NEW.request_id,NEW.owner_id,1,device_challenge,'review:'||NEW.request_id,NEW.reviewed_at,NEW.reviewed_at+2592000
 FROM device_signin_requests WHERE request_id=NEW.request_id;
 INSERT INTO test_renewal_permits(device_id,owner_id,owner_revision,valid_until)
 VALUES(NEW.device_id,NEW.owner_id,1,NEW.reviewed_at+15552000);
END;
CREATE TRIGGER apply_test_renewal AFTER INSERT ON test_device_renewals
BEGIN
 UPDATE authorized_devices SET expires_at=NEW.expires_at
 WHERE device_id=NEW.device_id AND expires_at=NEW.previous_expiry
 AND revoked_at IS NULL AND expires_at>NEW.renewed_at
 AND expires_at<=NEW.renewed_at+604800 AND NEW.expires_at>expires_at
 AND NEW.expires_at<=NEW.renewed_at+2592000
 AND EXISTS (SELECT 1 FROM test_renewal_permits p JOIN business_owners o
 ON o.owner_id=p.owner_id AND o.revision=p.owner_revision AND o.enabled=1
 WHERE p.device_id=NEW.device_id AND p.disabled=0 AND p.valid_until>=NEW.expires_at
 AND p.owner_revision=authorized_devices.owner_revision AND p.owner_id=authorized_devices.owner_id);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Renewal unavailable') END;
END;
