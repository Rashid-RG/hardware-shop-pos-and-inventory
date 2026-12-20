# Windows 1.0.43 TEST acceptance

This branch is for the Dell TEST installation. Keep production mail, updates and shop data separate.

## Staging service

1. Back up the staging D1 database and rehearse the migration on a disposable copy. Apply cloud/mail-relay/migrations/20261222_owner_proof_rotation.sql after 20261221_owner_signup.sql. Verify the added trigger and unchanged owner and installation counts.
2. Deploy the matching staging Worker with signup enabled. Keep MAIL_OWNER_PROOF_RENEWAL_ENABLED off until the schema is verified. Enable it only on the test service. No changes to the provider, quotas, customer permissions or notification flags are needed.
3. Test the final seven-day window on an isolated clock or fixture. Confirm a 30-day successor bound to the same enabled owner and device, old credential rejection, and safe retry after a lost response. Disable renewal to pause rotation. Keep the trigger, credential history and status endpoint intact. An expired or revoked owner requires review. Never reset the clock on a live PC.
4. Existing installed signup owners with an enabled local binding participate in automatic checks. No new enrollment is attempted. Test credentials remain verification-only. Keep manual review for previously registered addresses and separate consent and hosted grants for invoices.

## Dell

- Confirm the installed version and normal readiness before a protected update. Check free space and a recent verified backup. Sign only the exact green TEST commit. A pending incident or unknown result requires review.
- Enable the verified business owner. Reopen Business email to inspect the last background check. Test with the relay offline, then online. Confirm no new OTP or invoice delivery.
- Connect the matching Google account, save both keys offline, run an encrypted backup, verify it and enable the daily schedule. Exercise an offline upload and reconnect. Check history for verified upload of the retained archive. Confirm daily catch-up after the PC has been off. The ERP server must be running.
- On an isolated replacement PC, choose recovery, paste the saved kit and confirm the original Google account. Test a download and isolated restore. Never replace the live database during this test. Check malformed and identical keys.
- Save a draft, close and reopen. Sleep during idle time and wake. Check the previous draft and transaction counts before resuming. An actual lost writer must still block writes.
- Test the signed feed with a separate test channel and matching trust. Verify outage retries and normal six-hour checks. Exercise Later, then approved install on close, protected backup, release switch and rollback with disposable data.
- Repeat on Windows 10. Keep production GitHub and Render publication separate until approval. Verify the live signed manifest and archive after publication.

## Separate TEST approvals

Use isolated staging only. Apply the next two migrations in filename order, 20261223_invoice_review and 20261224_reviewed_owner_move, in atomic migrations. The second replaces the signup confirmation trigger. Check schema, owner and delivery counts, and test normal signup before exposing either feature. Never roll back to an older Worker while invoice credentials are live. Disable issuance and revoke the test invoice credentials first.

- Invoice access requires MAIL_INVOICE_REVIEW_ENABLED, the existing customer verification and invoice service gates, and the existing renewal gate for invoice credentials. In Business email the enabled owner requests approval with password and consent before adding customer email preferences. An independent operator checks the actual source ID, device ID, owner revision and consent. Only the operator can populate approval_ref and approved_at (UTC seconds) in mail_invoice_review for the exact pending row within seven days. Set revoked to 1 to retire it. Recheck approval in the app. Verify separate customer consent, mailbox verification and hosted invoice grant on a controlled address. Test withdrawal and duplicate prevention. Never approve arbitrary pending rows. Other owner and customer message types remain disabled on this device.
- For a fresh replacement, enable MAIL_REVIEWED_MOVE_ENABLED after the migration. The owner gives support the new setup ID from Business email. After independent ownership and destination checks, support retains a unique evidence reference and inserts an approval in mail_owner_move for the precise source installation, target ID, owner ID and revision. Use current UTC seconds and expiry within one hour. Cancel unused approvals. The owner requests a new OTP after approval. Confirmation retires the earlier relay proof and invoice device. This does not revoke Google access, erase local records or move a database. Check the old PC separately. A replacement receives verification only. Financial mail on a replacement still requires a separate migration review and is unavailable through fresh invoice signup.
- Keep the reviewed move feature enabled for replacement status and renewal. Test the lost-confirmation case, owner revision changes, expiry, revoked devices, a disabled service, and failed trigger rollback. Never reset a credential inventory, delivery ledger or replay evidence.
