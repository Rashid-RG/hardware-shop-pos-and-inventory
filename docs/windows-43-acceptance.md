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
