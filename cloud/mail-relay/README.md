# ARS managed transactional mail relay

Status: provider adapter, authorization/delivery ledger, staging notification handler and pre-provisioned owner OTP verification implemented. All 20 focused tests passed locally using Node 22.16.0, real in-memory SQLite and simulated provider responses. No hosted deployment or desktop integration is enabled. Existing protected SMTP remains unchanged.

The design keeps the master mail provider credential in a separate hosted service, never in the POS installer, browser, repository, account broker or customer database. The provider adapter targets Brevo's transactional API (https://developers.brevo.com/reference/send-transac-email), sends one configured recipient, and classifies only a valid HTTP 201 message ID response as provider acceptance. It does not claim inbox delivery. Invoice attachment input is limited to one inline PDF-shaped base64 payload, at most 5 MiB; PDF generation and semantic verification remain the caller's responsibility.

## Required relay boundary

- Separate mail service from the account broker, whose current contract excludes invoice data. No unrestricted public send-mail endpoint.
- Provision an expiring, independently authorized installation enrollment tied to the registered email. Initial email OTP cannot depend on a previously verified cloud account; bootstrap must use separate constrained authorization. No arbitrary address entry, self-issued invitation or desktop master secret.
- Use scoped, revocable installation credentials with server-side recipient and permitted message-kind binding. Verify the existing owner and device when available. Password-reset requests need their own non-enumerating, rate-limited authorization design; never send local passwords or backup keys to the relay.
- Render approved templates and validate inputs, enforce per-installation and global limits, reject arbitrary recipient/CC/BCC/sender/attachment URL overrides, and retain minimal audit data. Disclose invoice PDF processing by the mail service and provider before enrollment.
- Implement atomic durable reservation of each owner/event identity before provider submission, retaining intent outside restored POS data. The provider adapter uses the separate durable delivery ledger through its reservation callback. Uncertain results are held for review, never automatically resubmitted.
- Keep checkout's existing local outbox and replay evidence. No network calls inside sale or payment transactions. Integrate the managed transport only after authenticated status/preflight and verified owner binding; no silent fallback after a send attempt.
- Validate actual provider size and quota limits, verified sender/domain, secret rotation, monitoring and privacy retention. The 5 MiB adapter cap is an initial conservative design choice, not a provider limit. Do not discard oversized invoices or claim delivery.
- Verify registration OTP, welcome, password recovery, invoice PDFs, customer payments, full and partial returns and daily summaries on isolated staging accounts; simulate offline operation, rate exhaustion, duplicate requests, connection loss, restore and expired credentials. Test actual installed Windows offline billing and replacement-computer recovery before release.

## Internal ledger implementation

The migration `migrations/0001_delivery.sql` and module `delivery-ledger.mjs` define separate owner bindings, expiring/revocable hashed installation credentials, and durable owner/event reservations. The SQL checks live identity and consumes per-owner and global UTC-day quotas atomically before submission. All reserved, accepted and uncertain records count against quota. The deduplication key deliberately omits installation ID and owner revision to retain replay protection across credential replacement. A reserved record left by a crash is held for review and cannot be reclaimed. The ledger retains no invoice content, raw credential, OTP or provider response.

These persistence primitives are not a public provisioning API. Trusted administration must generate high-entropy 32-byte credentials, store only their hashes, independently establish the owner binding, and provision narrowly scoped verification or notification credentials. Verification credentials can only request owner verification; they cannot send business notifications or password resets. Initial OTP lifecycle and credential promotion are implemented below. Trusted provisioning, replacement-device enrollment, reactivation and password recovery remain incomplete. Global quota must be supplied by trusted deployment configuration, never by a request. Event identities must be stable and derived from validated business records, not arbitrary caller-chosen retry IDs. Revocation is checked at reservation; a previously reserved in-flight provider request cannot be recalled. No live D1 migration or concurrent multi-instance cloud acceptance has been performed.

## Staging-only notification handler

`worker.mjs` requires explicit `MAIL_RELAY_MODE=staging`, a trusted D1 binding `DB`, platform rate limiter `MAIL_RATE_LIMIT`, secret `BREVO_API_KEY`, configured `MAIL_SENDER`, and server-owned `MAIL_GLOBAL_DAILY_LIMIT`. It exposes only HTTPS POST `/v1/notifications/:kind` for welcome, invoice, customer payment, full refund, partial return and daily summary. Unknown paths, password recovery and public self-enrollment routes are excluded. Two restricted verification routes are described below. The trusted Cloudflare edge must supply CF-Connecting-IP; the rate limiter is an additional approximate abuse limit, not the durable quota. Never deploy behind an untrusted proxy that can spoof that header.

The handler authenticates before reading the bounded JSON payload, derives the recipient from the owner binding, rejects arbitrary HTML and recipient overrides, renders existing branded templates, and reserves the event before calling the provider. Event identities derive from validated record identifiers in the request (not a separate retry ID); these identifiers are still supplied by the authenticated installation, not independently attested proof of a committed POS transaction. The eventual desktop integration must use immutable local outbox snapshots, and a trusted provisioning/authorization workflow is required. Attached PDFs are size/shape checked, not semantically verified against the sale. No invoices, OTPs or credentials should be logged. An ambiguous send or settlement failure is held for review; never fall back to SMTP or retry with a changed identifier.

The route is deliberately unavailable in production mode. Do not provision live owners or activate the service until secure enrollment, consent, immutable snapshot integration, credential storage/rotation, hosted concurrency and quota tests, real provider delivery, and installed acceptance are complete.

## Pre-provisioned registration verification

Apply `0002_verification.sql` after `0001_delivery.sql` to a separate staging database. Trusted administration must first independently authorize the registered address, provision an enabled unverified owner with a stable owner ID, and provision a short-lived verification-scope installation credential generated from 32 cryptographically random bytes. Only the credential hash belongs in the database. This batch deliberately does not include a public provisioning endpoint, invitation redemption, or automatic device enrollment.

Configure an independent random 32-byte base64url `MAIL_VERIFICATION_SECRET` in the hosted secret store, never in the installer. HTTPS POST `/v1/verification/request` accepts only an empty JSON object and a valid bootstrap bearer credential. The recipient comes from the owner binding. The six-digit OTP has a ten-minute lifetime, a durable 60-second resend cooldown, five confirmation attempts and the existing central delivery quotas. The challenge digest uses HMAC and binds owner, installation, revision, recipient and challenge identity. The response contains a challenge ID, not the OTP; acceptance means only provider acceptance.

POST `/v1/verification/confirm` accepts the challenge ID, OTP and a new high-entropy installation token generated by the trusted desktop client. The client must persist that token securely before submitting the confirmation. SQLite trigger promotion verifies the owner and replaces the old bootstrap credential atomically; the replacement expires after 30 days. The old token cannot send notifications or repeat verification. A lost confirmation response must be reconciled using the retained new credential, not by recreating the owner. A lost request response may require a new code after the cooldown. Do not automatically resend an uncertain submission. Client credential storage, status-only reconciliation, provisioning UI, renewal, replacement-device authorization, actual OTP delivery and hosted trigger acceptance are pending.

## Desktop credential client (source implemented, tests pending)

The Windows account credential worker now accepts two independent immutable record types, `mailbootstrap` and `mailnext`, with separate DPAPI record entropy. It retains the existing private ACL, CurrentUser DPAPI, pipe-only secret transfer, exclusive creation and exact replay verification. These records do not appear in the cloud device inventory. They must not be exported with database backups or exposed through renderer/API responses. DPAPI is not protection from malware running as the same Windows user.

`scripts/managed-mail-client.mjs` provides a server-side client bound to an exact configured HTTPS origin and pre-provisioned owner, installation and email. The read-only authenticated POST `/v1/installation/status` checks current credential scope without sending an email. The replacement credential is generated locally and stored before OTP confirmation. A lost confirmation response is reconciled by checking the retained replacement credential, never by assuming success or automatically repeating a send. Wrong codes reuse the retained token for that challenge. Bootstrap and replacement records remain immutable; cleanup and renewal are separate future operations.

This client is not called by the installed POS, registration flow or invoice worker. A trusted provisioning mechanism, durable local selection of the active credential, consent, outbox snapshot mapping, status/error UI, credential renewal, hosted acceptance and Windows native acceptance must precede activation. No master provider secret is stored in the client. Existing local SMTP and checkout remain unchanged. Do not implement fallback to SMTP after ambiguous central submission.

New tests: `tests/managed-mail-client.test.mjs` (mocked transport and storage), extended status-route coverage in `tests/managed-email-verification.test.mjs`, and extended actual Windows DPAPI checks in `tests/windows-account-credential-native.test.mjs`. These changes have not yet been executed.

## Managed local outbox adapter

The existing `backend/services/businessEmailWorker.mjs` now accepts an optional managed transport adapter, constructed by `backend/services/managedOutboxAdapter.mjs`. This is a worker-level integration, not a production activation. The application scheduler still selects the original SMTP path.

The adapter accepts a protected binding of local owner revision, exact recipient, central owner/installation identifiers and retained credential ID. It maps the already committed invoice, payment, full-refund, partial-return and daily-summary snapshots into the relay's approved template contract, whitelists body fields, and derives stable event identities from the saved records. Invoice PDFs are rendered using the existing callback and must fit the initial 5 MiB cap. Rendering/validation or authorization failure before the send intent leaves the job eligible for existing bounded-backoff retry. Persistent invalid records or oversized PDFs need visible review handling before production rollout.

The worker rejects simultaneous SMTP/managed selection and refuses managed delivery without the existing local replay guard. It checks the live owner before posting the send intent, reserves durable local evidence, then submits through the desktop client, which rechecks the expected owner and installation. An ambiguous response after intent is held, never automatically retried or sent through SMTP. Nothing is added to checkout's network path.

Activation remains blocked on trusted enrollment, a durable local/remote owner binding, secure persistent selection of the active transport/credential outside restorable data, consent, cutover and replay reconciliation (including previously sent SMTP messages), renewal and hosted/native acceptance. Do not enable the managed path merely by matching email addresses or using an environment variable. Local registration verification and welcome-email dispatch still use the existing SMTP flow; they have not yet been integrated with central verification.

Focused execution: Node 22.16.0, 11 passed, 0 failed, using the existing mocked POS database/transport and six new managed adapter cases. Exact matching Git blob hashes were verified for the existing outbox (18d092fee441f54998579f28c18ae06eac975d95), updated worker (ec414d04601c79548c556bd2b84b00c365b71af2), adapter (5b7817da9929635502323fa26c75b6fef22f2715), relay (1510a82fa42960f417bc89ac91e9f2021d1dd677), template (2b35b64fb7dfe392385404ed6fec82de78a0e33f), existing worker tests (9e24aedce5003576880e9736066c402e658ac230), new adapter tests (3b6dd053a08fc35d77a9c991df829400717030c2). This run does not exercise live PostgreSQL, Windows DPAPI, the updated desktop client, or live email.

```sh
node --test tests/business-email-worker.test.mjs tests/managed-outbox-adapter.test.mjs
```

## Focused tests

```sh
node --test tests/managed-email-provider.test.mjs tests/managed-email-ledger.test.mjs tests/managed-email-relay.test.mjs tests/managed-email-verification.test.mjs tests/managed-mail-client.test.mjs tests/windows-account-credential-native.test.mjs
```

The test injects mock fetch and reservation functions, uses no credentials or network, and does not establish live provider delivery, durable reservation persistence, authorization, or deployment readiness.

The ledger tests require Node 22 with node:sqlite support. They execute the actual SQL through a local D1-shaped adapter, not a hosted D1 database. The five tests passed with no failures against migration blob e04d62417f96340383a82ea579af2db0cd17f008, module blob e70be318b8e7ffd122a0c26f28cc9a6ced6226d0, and test blob fabfaa0e96d0d8c22f8bb6e7d48e3019797fb4ee.

The combined run returned 15 passed, 0 failed, using Node 22.16.0. Relay and relay-test blob hashes were bda38ea5f2d924e2708ee000f7fc2a3b49761f5b and 4dfc79fd076be3082f4843cb0446f1edace3ed84; the shared template blob was 2b35b64fb7dfe392385404ed6fec82de78a0e33f. The provider adapter and ledger/schema hashes also matched the repository. These tests do not establish actual Cloudflare runtime or Brevo acceptance.

Latest combined run: 20 passed, 0 failed. Verified Git blob hashes for the new migration, verification module, worker and tests: f80eb3be26b2753afcac2fe83f9a2d7895d73ab9, 94053ee849e5d4e6fe2c416e5221462364e2d1b3, 123744402392989856cce57e515b706529e3d041, 9c729b5e320212c572e2dc2fb61b1ebbe0b56927. Local SQLite execution and mock provider responses are not proof of hosted D1 execution or email delivery.
