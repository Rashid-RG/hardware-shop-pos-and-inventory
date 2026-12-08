-- The server stores only an authenticated encrypted key envelope.
-- It cannot derive the key from an email, device token, or Google identity.
CREATE TABLE owner_recovery_envelopes (
  owner_id TEXT PRIMARY KEY NOT NULL REFERENCES business_owners(owner_id),
  envelope TEXT NOT NULL CHECK(length(envelope)<=1200),
  envelope_digest TEXT NOT NULL CHECK(length(envelope_digest)=43),
  created_at INTEGER NOT NULL,
  created_by_device TEXT NOT NULL REFERENCES authorized_devices(device_id),
  owner_revision_at_creation INTEGER NOT NULL
);
-- Initial publication is immutable. Rotation needs a separate verified
-- migration protocol; a second device cannot silently replace the keys.
CREATE TRIGGER prevent_recovery_envelope_replacement BEFORE UPDATE ON owner_recovery_envelopes
BEGIN
  SELECT RAISE(ABORT,'Recovery envelope is immutable');
END;
CREATE TRIGGER prevent_recovery_envelope_removal BEFORE DELETE ON owner_recovery_envelopes
BEGIN
  SELECT RAISE(ABORT,'Recovery envelope removal requires migration');
END;
