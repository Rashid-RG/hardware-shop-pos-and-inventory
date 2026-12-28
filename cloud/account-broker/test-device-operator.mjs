// Private staging administration only. Never expose these statements over HTTP.
// Verify the business, Google identity and displayed request on that exact
// computer independently. Supply a fresh owner ID and device UUID.
export const inspectSetup=`
 SELECT request_id,setup_email,setup_subject,expires_at
 FROM device_signin_requests WHERE request_id=? AND phase='pending-approval'
 AND setup_subject IS NOT NULL AND setup_email IS NOT NULL AND owner_id IS NULL
 AND enrollment_hash IS NULL AND expires_at>unixepoch()`;
export const reviewFirstComputer=`
 INSERT INTO reviewed_first_devices(request_id,owner_id,device_id,reviewed_at)
 SELECT request_id,?,?,unixepoch() FROM device_signin_requests
 WHERE request_id=? AND setup_email=? COLLATE BINARY AND setup_subject=?
 AND phase='pending-approval' AND expires_at>unixepoch()
 AND owner_id IS NULL AND enrollment_hash IS NULL
 RETURNING request_id,device_id`;

// Existing registrations are grandfathered only after a separate explicit
// decision. Disabling a permit is terminal for the original authorization.
export const permitExistingComputer=`
 INSERT INTO test_renewal_permits(device_id,owner_id,owner_revision,valid_until)
 SELECT d.device_id,d.owner_id,d.owner_revision,d.authorized_at+15552000
 FROM authorized_devices d JOIN business_owners o
 ON o.owner_id=d.owner_id AND o.revision=d.owner_revision
 WHERE d.device_id=? AND d.owner_id=? AND d.owner_revision=? AND o.email=? COLLATE BINARY
 AND o.enabled=1 AND d.revoked_at IS NULL AND d.expires_at>unixepoch()
 AND d.authorized_at<=unixepoch() AND d.expires_at<=d.authorized_at+2592000
 RETURNING device_id,valid_until`;
export const stopRenewal=`
 UPDATE test_renewal_permits SET disabled=1 WHERE device_id=? AND owner_id=? AND owner_revision=?
 RETURNING device_id`;
