# Fresh Windows TEST mail setup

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
