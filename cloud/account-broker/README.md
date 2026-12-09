# ARS account broker (internal development)

This separate Cloudflare Worker authenticates Google identities, not POS sessions. It never receives a database dump, backup encryption password, Drive refresh token, invoice, or local administrator password. Existing offline login is unchanged.

## Current scope

- The desktop creates a random 32-byte device verifier and submits its SHA-256 base64url challenge.
- The Worker returns a short-lived browser authorization URL.
- Google authorization uses a fixed callback, state, browser-bound cookie, PKCE S256 and nonce.
- The Worker verifies the signed Google ID token with Google's published public keys. Existing owners must match the stable Google subject and verified email. New owners need a separately provisioned, expiring enrollment invitation tied to their independently verified email.
- D1 atomically consumes the sign-in request and enrollment invitation. Google sign-in only reaches pending device approval.
- A separate approval code, bound to the request and owner revision, authorizes possession of the original device verifier for 30 days. An existing authorized device can issue a single-use approval code for another verified request belonging to the same owner. Revoking an issuing device invalidates its outstanding codes.
- First-device approval and enrollment invitations must be provisioned through a trusted administrative channel; no public self-enrollment or bootstrap endpoint exists. The device verifier is a secret, not a hardware attestation. The internal Windows client stores it using CurrentUser DPAPI in an ACL-restricted account-credentials directory.
- The client-side recovery envelope encrypts the two original managed backup keys and the stable Drive permission ID using HKDF-SHA256 and AES-256-GCM, with a separate randomly generated 32-byte recovery code. The broker never receives that code or the plaintext keys. An authorized device can publish the initial immutable envelope and another current device of the same owner can retrieve it. Publication retries must use the exact same envelope. Preserve the original code offline before publishing; losing it and every original key copy makes decryption impossible.
- The Windows client validates the broker origin and registered administrator email before retaining a device credential. It stores the exact encrypted envelope and recovery code with DPAPI before publication, enabling byte-identical retries. DPAPI protects against other Windows users, not malware running as the same user; the offline recovery code must still be saved independently.
- The Backup & Recovery account panel now supports Google device approval and protection of the original managed backup keys after a verified cloud backup. The server verifies the original encrypted configuration, owner email, Drive permission ID and previous verified remote backup before publishing an envelope. On a replacement computer, an authorized device and saved recovery code can establish a fresh read-only Drive connection using the original keys without exposing those keys to the UI. The original account must still complete Google's Drive authorization. Select/download/test a backup separately; connecting never replaces business data or authorizes operational recovery.
- Recovery-key rotation, automatic registration-time enrollment, fully automatic restore and production deployment remain unimplemented. Google sign-in and the envelope alone do not grant recovery or billing access. The original Drive account must separately authorize read-only access and the restored backup must pass the recovery checks.

## Automatic backup discovery after read-only reconnection

After the existing authenticated `connect-recovery` operation establishes the original Drive connection read-only, the POS now lists encrypted backup names and reports an advisory discovery result. The broker device and local owner admission are rechecked before and after listing and before returning a candidate. A unique, dated v2 archive with uploads is suggested only when it is the newest and every listed managed set has an interpretable capture date. Unknown or future timestamps, ties, and a newest database-only or legacy copy require manual review; the system never silently selects an older complete-format archive.

The candidate is explicitly untested: the name does not prove archive completeness, verified upload, ownership of its contents or successful restoration. The account panel displays the discovery outcome and directs the owner to the existing backup selection and isolated verification flow. If listing fails, the established read-only connection is retained; retry discovery through the existing backup list, not by reconnecting. The operation never downloads or restores a database, changes backup scheduling, authorizes a new POS session, or grants operational recovery.

Four focused tests in `tests/account-recovery-discovery.test.mjs` cover candidate selection, ambiguity/incomplete-copy rejection, failed listings, and changing authorization. Tests are committed, not executed. Direct GitHub checkout failed with DNS resolution in the development environment. Full application build, Google browser authorization, live Drive listing and installed acceptance remain pending. A replacement computer still needs approved device identity, saved recovery code, original Drive authorization and the existing local owner requirements. No live account, backup or database was changed. Do not bypass owner verification to simplify replacement-computer recovery.

## Deployment prerequisites (not provisioned)

1. Create a separate Cloudflare D1 database and apply all three migrations in order (`0001_identity.sql`, `0002_device_approval.sql`, `0003_recovery_envelope.sql`).
2. Create a Google OAuth web application with the exact HTTPS redirect URI `https://YOUR-BROKER-HOST/v1/google/callback` and scopes `openid email`.
3. Copy `wrangler.example.toml` to a private deployment configuration and replace the placeholders. Bind D1 as `DB`. Set `GOOGLE_CLIENT_SECRET` using the Worker secret store; never embed it in the POS or Git.
4. Configure abuse limits on the public start, authorize, callback, status, approve, issue-approval, check, revoke and recovery envelope routes; test the HTTPS origin and disable sensitive request URL/body logging. Do not deploy publicly until these protections and enrollment are ready.
5. For isolated staging only, provision a test owner or an enrollment invitation after independently verifying the owner. Generate a random 32-byte base64url code, retain only its SHA-256 base64url hash in D1, and deliver the code through a trusted out-of-band channel. A first-device approval must likewise be provisioned against its exact pending request and owner revision. Never issue invitations or approvals merely because an email or request ID was supplied.
6. Run the regression suite and actual browser sign-in against a staging account.

The Worker uses no npm dependencies. The scheduled cleanup removes expired device requests only, never owner bindings. Do not treat Google identity verification as permission to restore business data.

References: https://developers.google.com/identity/openid-connect/openid-connect and https://developers.cloudflare.com/d1/worker-api/.

## Staging provisioning runbook (owner-operated)

Use Node 22 and Wrangler 4.36.0 or newer. Run from `cloud/account-broker` in the checked-out development branch, not from an installed POS. Use a dedicated staging Worker, D1 database, custom HTTPS subdomain, and Google web OAuth client. Keep staging off production POS installations.

1. Authenticate locally using `npx wrangler@4 login` and confirm the selected Cloudflare account using `npx wrangler@4 whoami`. Create only the new staging database with `npx wrangler@4 d1 create ars-account-broker-staging`. Record the returned database UUID.
2. Configure the Google OAuth consent screen for your staging test account. Create a Web application OAuth client with the exact redirect URI shown in the next step. Keep the client secret in your password manager, not in the terminal command line or repository.
3. Generate the private config with `node prepare-staging-config.mjs HTTPS_ORIGIN GOOGLE_CLIENT_ID D1_UUID REQUEST_NAMESPACE SENSITIVE_NAMESPACE`. Replace all five arguments with the actual values. The two namespace IDs must be distinct and unused in this Cloudflare account. The generator refuses to overwrite an existing config. Confirm `git check-ignore wrangler.toml` succeeds. No Google client secret belongs in this file.
4. Run `npx wrangler@4 deploy --dry-run --config wrangler.toml` and inspect the resulting binding summary. Apply staging migrations with `npx wrangler@4 d1 migrations apply DB --remote --config wrangler.toml` and verify `npx wrangler@4 d1 migrations list DB --remote --config wrangler.toml` has no pending migrations. Verify the account/database identity before confirming.
5. Deploy without public routes using `npx wrangler@4 deploy --config wrangler.toml`. Add `GOOGLE_CLIENT_SECRET` using `npx wrangler@4 secret put GOOGLE_CLIENT_SECRET --config wrangler.toml` and the interactive secret prompt. Keep workers.dev and preview URLs disabled. In the Cloudflare dashboard, verify the two rate limiter bindings, D1 binding, disabled observability and absence of request URL/body logs. Do not create a public domain until these checks pass.
6. Attach the exact staging custom domain in Workers & Pages under the Worker's Domains & Routes settings. Do not attach any production route. Verify HTTPS and Google redirect URI. A malformed device request must return 400, an unknown route 404 and no route may grant recovery authorization. Test a single independently approved staging identity, replay rejection, device approval, encrypted-envelope publication/retrieval and revocation. Do not upload shop records.
7. Retain redacted acceptance results. Production rollout is a separate decision and requires installed recovery acceptance, verified backup retention, and explicit first-device enrollment procedures. Never bypass the existing owner and device approvals to make staging easier.

Rate limit bindings use approximate per-location counters; they are not strict global quotas. Configure independent platform-level abuse protection as appropriate before production exposure.

Cloudflare references:
- https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- https://developers.cloudflare.com/d1/reference/migrations/
- https://developers.cloudflare.com/workers/wrangler/configuration/
