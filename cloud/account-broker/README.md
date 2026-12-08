# ARS account broker (internal development)

This separate Cloudflare Worker authenticates Google identities, not POS sessions. It never receives a database dump, backup encryption password, Drive refresh token, invoice, or local administrator password. Existing offline login is unchanged.

## Current scope

- The desktop creates a random 32-byte device verifier and submits its SHA-256 base64url challenge.
- The Worker returns a short-lived browser authorization URL.
- Google authorization uses a fixed callback, state, browser-bound cookie, PKCE S256 and nonce.
- The Worker verifies the signed Google ID token with Google's published public keys. Both the pre-enrolled stable Google subject and verified email must match.
- D1 atomically consumes the sign-in request. The original device can read pending status using its verifier. No device, recovery, or billing grant is issued.
- Account enrollment, explicit device approval/revocation, encrypted recovery-key transfer and the native desktop UI are not yet implemented.

## Deployment prerequisites (not provisioned)

1. Create a separate Cloudflare D1 database and apply `migrations/0001_identity.sql`.
2. Create a Google OAuth web application with the exact HTTPS redirect URI `https://YOUR-BROKER-HOST/v1/google/callback` and scopes `openid email`.
3. Copy `wrangler.example.toml` to a private deployment configuration and replace the placeholders. Bind D1 as `DB`. Set `GOOGLE_CLIENT_SECRET` using the Worker secret store; never embed it in the POS or Git.
4. Configure abuse limits on the public start, authorize, callback and status routes; test the HTTPS origin and disable sensitive request URL/body logging. Do not deploy publicly until these protections and enrollment are ready.
5. For isolated staging only, provision a test owner with the independently verified Google subject and exact registered email. Do not use email alone as authorization for enrollment.
6. Run the regression suite and actual browser sign-in against a staging account.

The Worker uses no npm dependencies. The scheduled cleanup removes expired device requests only, never owner bindings. Do not treat Google identity verification as permission to restore business data.

References: https://developers.google.com/identity/openid-connect/openid-connect and https://developers.cloudflare.com/d1/worker-api/.
