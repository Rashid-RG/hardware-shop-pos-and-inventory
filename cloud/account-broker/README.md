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

## Deployment prerequisites (not provisioned)

1. Create a separate Cloudflare D1 database and apply all three migrations in order (`0001_identity.sql`, `0002_device_approval.sql`, `0003_recovery_envelope.sql`).
2. Create a Google OAuth web application with the exact HTTPS redirect URI `https://YOUR-BROKER-HOST/v1/google/callback` and scopes `openid email`.
3. Copy `wrangler.example.toml` to a private deployment configuration and replace the placeholders. Bind D1 as `DB`. Set `GOOGLE_CLIENT_SECRET` using the Worker secret store; never embed it in the POS or Git.
4. Configure abuse limits on the public start, authorize, callback, status, approve, issue-approval, check, revoke and recovery envelope routes; test the HTTPS origin and disable sensitive request URL/body logging. Do not deploy publicly until these protections and enrollment are ready.
5. For isolated staging only, provision a test owner or an enrollment invitation after independently verifying the owner. Generate a random 32-byte base64url code, retain only its SHA-256 base64url hash in D1, and deliver the code through a trusted out-of-band channel. A first-device approval must likewise be provisioned against its exact pending request and owner revision. Never issue invitations or approvals merely because an email or request ID was supplied.
6. Run the regression suite and actual browser sign-in against a staging account.

The Worker uses no npm dependencies. The scheduled cleanup removes expired device requests only, never owner bindings. Do not treat Google identity verification as permission to restore business data.

References: https://developers.google.com/identity/openid-connect/openid-connect and https://developers.cloudflare.com/d1/worker-api/.
