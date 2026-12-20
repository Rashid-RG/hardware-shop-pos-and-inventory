# Fresh Windows TEST mail setup

## Direct verification in 1.0.42 TEST

For an eligible local Windows installation with no existing mail setup or history, sign in as the unrestricted Super Admin and open **My account → Business email**. Check the address entered during registration, accept email processing, enter the administrator password and choose **Send verification code**. Enter the six digits and choose **Verify email**. The code expires after ten minutes. Wait at least a minute before requesting a new code. Never send a code to support.

Choose **Enable verified owner** with separate consent and password for Google Drive setup. Notification delivery, recovery and renewal remain off. If verification was interrupted, check the saved verification on this PC before requesting another code. A registered address on another device requires a separate recovery review. The new path never replaces it.

### TEST service rollout

1. Review the staging Worker and D1 bindings, back up staging D1 and rehearse on an isolated copy. Check for the existing mail ledger, owners, installations, invitation and retirement tables. Apply the additive migration `cloud/mail-relay/migrations/20261221_owner_signup.sql` once after the earlier migrations. Verify both signup triggers, foreign keys and unchanged legacy counts.
2. Deploy the updated `cloud/mail-relay/worker.mjs` with its imports to the existing pinned staging origin. Retain the trusted network limiter, sender settings, global quota, verification secret and provider key. Keep the daily limit fixed across all instances during a UTC day. Enable `MAIL_OWNER_SIGNUP_ENABLED=true` only on the isolated TEST service after validation. The public request endpoint accepts a fixed OTP template only. It has no application attestation. Monitor mail use and disable the flag to stop signup if abused.
3. Test a new controlled inbox on a signed 1.0.42 TEST build. Check the old installation independently. A verification-only installation can prove owner status for 30 days. It cannot deliver invoices. Disabling signup also pauses online status checks. Preserve the tables and evidence on rollback.

The following invitation procedures remain for older or separately provisioned installations.

Use a separate, clean Windows TEST installation. Preserve existing data and session evidence. This does not repair or replace an installed configuration. Ordinary CI packages omit the profile.

## Fresh Windows setup with a local profile

On the installation location screen, select **Use a TEST email setup file** and continue. Choose the original ARS-Dell-TEST-Mail.txt from a local fixed drive. Setup checks the exact file before copying the app and checks the same bytes again before creating credentials. Cancelling stops setup. A packaged profile takes precedence and cannot be replaced. Leave the box clear to omit optional mail settings on ordinary media. Record the mail installation ID at completion. This step sends no email.

## Release operator

In a clean checkout of the reviewed TEST commit, supply a file outside the checkout containing only the approved public staging HTTPS origin. The packager and setup wizard both pin the exact origin. A trailing newline in the source file is optional. Keep credentials, email addresses and invitations out of the release.

```powershell
$commit = git rev-parse HEAD
python scripts/package-shop-pilot.py $commit .\mail-test-output --test-mail-origin-file $originFile
```

Use a fresh output directory. Continue with the standard Windows supervisor, native packaging, review and signing process. Do not distribute the source ZIP as an installer. The generated profile is part of PILOT-FILES.json. Each new installation creates its own ID before the first exclusive runtime write. Record the public mail installation ID on the completion screen. If unavailable, retain the installation for support review.

## Trusted TEST operator

Independently verify the owner, registered email, fresh installation ID and staging database. Use the existing POSIX private operator environment and an owner-only output directory. The reviewed commands below are alternatives. Replacement requires the exact expired, unredeemed predecessor and a different fresh installation ID. Never replace a live grant. Stop on uncertain output and use the existing operator review process.

```sh
node cloud/mail-relay/operator-invite.mjs issue-for-setup "$owner" "$email" "$setupId" "$directory" --reviewed
node cloud/mail-relay/operator-invite.mjs replace-for-setup "$owner" "$email" "$setupId" "$directory" "$previousId" --reviewed
```

Issue only when the approved local administrator is ready. Transfer the private one-time invitation directly through the approved channel. Never put it in a ticket, chat, command line or release. Do not run the Step 31C runtime editor.

## Local administrator

Open My account → Business email. Confirm the registered address and use the installation invitation. Requesting an OTP is a separate action that can send a real test email. Use only an approved TEST inbox. This profile leaves activation, automatic delivery, customer verification, recovery and renewal off.

Google Drive requires a separately enabled, verified owner for new backup setup. After separate authorization, verify Google account ownership, save both recovery keys securely, test an encrypted backup, and test restoration in isolation before handover. Never use recovery mode to bypass owner verification.

## Expired invitation on the same TEST installation

Use this procedure only when the original setup ID still matches the installed ERP. A change of PC or installation still uses the separate replacement procedure above.

1. Confirm the staging database identity, take a backup, and verify that migration 0005 and its original replacement trigger are present. Test the upgrade on a disposable copy. Apply `cloud/mail-relay/migrations/20261218_same_setup_reissue.sql` once as an atomic migration. Verify that the new trigger is present, the old replacement trigger is absent, and the invitation and retirement rows are unchanged. Stop on schema drift or incomplete migration. Keep the history tables intact.
2. Independently review the registered owner, approval, installed setup UUID and exact expired invitation. Record its `issued_at` as Unix seconds in `issued`. Require an unrevoked, unredeemed invitation and no installation. Keep the existing ERP runtime configuration unchanged.
3. On the trusted POSIX operator host, use an owner-only directory and run the following command once.

```sh
node cloud/mail-relay/operator-invite.mjs reissue-for-setup "$owner" "$email" "$setupId" "$directory" "$issued" --reviewed
```

If the response is lost, check for a ready file first. If only the protected pending file exists, resume with the same arguments while that package remains valid.

```sh
node cloud/mail-relay/operator-invite.mjs resume-reissue "$owner" "$email" "$setupId" "$directory" "$issued" --reviewed
```

Only transfer the confirmed ready package privately. Each reissue records the previous hash and its successor in `mail_invite_reissues`. Only a change of installation retires the setup ID in `mail_enrollment_retired`. The relay grants verification scope only. Reissuing does not enable automatic delivery or recovery.
