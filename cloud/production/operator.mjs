// Trusted operator statements. No HTTP endpoint, shell execution, credential
// generation or database connection. Bind parameters after independent review.
// Use a separate random secret for each approval and bind only its digest.
const active=role=>`EXISTS (SELECT 1 FROM ars_production_binding
 WHERE slot=1 AND service='${role}' AND origin=? AND service_id=? AND enabled=1)`;
export const inviteFirstOwner=`
 INSERT INTO owner_enrollment_invites(invite_hash,owner_id,email,expires_at)
 SELECT ?,?,?,unixepoch()+600
 WHERE ${active('account-recovery')}
 AND NOT EXISTS (SELECT 1 FROM business_owners)
 AND NOT EXISTS (SELECT 1 FROM owner_enrollment_invites WHERE consumed_at IS NULL AND expires_at>unixepoch())
 RETURNING owner_id,expires_at`;

export const approveFirstDevice=`
 INSERT INTO device_approval_codes(approval_hash,request_id,owner_id,owner_revision,expires_at)
 SELECT ?,r.request_id,r.owner_id,r.owner_revision,min(r.expires_at,unixepoch()+300)
 FROM device_signin_requests r
 JOIN business_owners o ON o.owner_id=r.owner_id AND o.revision=r.owner_revision
 WHERE r.request_id=? AND o.owner_id=? AND o.email=? COLLATE BINARY
 AND o.enabled=1 AND r.phase='pending-approval' AND r.expires_at>unixepoch()
 AND ${active('account-recovery')}
 AND NOT EXISTS (SELECT 1 FROM authorized_devices WHERE owner_id=o.owner_id)
 AND NOT EXISTS (SELECT 1 FROM device_approval_codes WHERE owner_id=o.owner_id
   AND consumed_at IS NULL AND expires_at>unixepoch())
 RETURNING request_id,expires_at`;

export const approveInvoiceDevice=`
 UPDATE mail_invoice_review SET approval_ref=?,approved_at=unixepoch()
 WHERE source_id=? AND device_id=? AND requested_at=?
 AND approved_at IS NULL AND approval_ref IS NULL AND revoked=0
 AND unixepoch() BETWEEN requested_at AND requested_at+604799
 AND EXISTS (SELECT 1 FROM mail_installations i JOIN mail_owners o ON o.owner_id=i.owner_id
   JOIN mail_signup s ON s.installation_id=i.installation_id AND s.credential_hash=i.credential_hash
   WHERE i.installation_id=mail_invoice_review.source_id AND o.email=? COLLATE BINARY
   AND s.email=o.email COLLATE BINARY AND s.confirmed_at IS NOT NULL
   AND o.enabled=1 AND o.verified=1 AND i.revoked=0 AND i.expires_at>unixepoch())
 AND EXISTS (SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mail_invoice_authorize' AND tbl_name='mail_invoice_review')
 AND ${active('customer-invoices')}
 RETURNING device_id,approved_at`;

// Check the request on the intended PC and the verified Google subject separately.
// A single insert consumes this one request and issues the first device and
// bounded renewal permit atomically. A replacement requires separate approval.
export const approveRecoverySetup=`
 INSERT INTO reviewed_first_devices(request_id,owner_id,device_id,reviewed_at)
 SELECT r.request_id,?,?,unixepoch() FROM device_signin_requests r
 WHERE r.request_id=? AND r.setup_email=? COLLATE BINARY AND r.setup_subject=?
 AND r.phase='pending-approval' AND r.expires_at>unixepoch()
 AND r.owner_id IS NULL AND r.enrollment_hash IS NULL
 AND NOT EXISTS (SELECT 1 FROM business_owners)
 AND ${active('account-recovery')}
 RETURNING request_id,device_id`;
