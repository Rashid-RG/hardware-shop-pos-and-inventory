-- Synchronize only the confirmed signup proof. A collision or missing
-- binding aborts the whole rotation, including the new expiry.
CREATE TRIGGER mail_signup_rotate_proof AFTER UPDATE OF credential_hash ON mail_installations
WHEN OLD.scope='verification' AND NEW.scope='verification'
 AND OLD.owner_id='self_'||OLD.installation_id AND NEW.credential_hash<>OLD.credential_hash
BEGIN
 UPDATE mail_signup SET credential_hash=NEW.credential_hash
 WHERE installation_id=OLD.installation_id AND credential_hash=OLD.credential_hash
 AND confirmed_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'Missing signup proof') END;
END;
