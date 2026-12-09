# ARS managed transactional mail relay

Status: provider adapter and internal authorization/delivery ledger implemented. Five mocked provider tests were previously reported passing; five new ledger tests passed on Node 22.16.0 using real in-memory SQLite and matching Git blob hashes. No service endpoint or desktop integration is enabled. Existing protected SMTP remains unchanged.

The design keeps the master mail provider credential in a separate hosted service, never in the POS installer, browser, repository, account broker or customer database. The provider adapter targets Brevo's transactional API (https://developers.brevo.com/reference/send-transac-email), sends one configured recipient, and classifies only a valid HTTP 201 message ID response as provider acceptance. It does not claim inbox delivery. Invoice attachment input is limited to one inline PDF-shaped base64 payload, at most 5 MiB; PDF generation and semantic verification remain the caller's responsibility.

## Required relay boundary

- Separate mail service from the account broker, whose current contract excludes invoice data. No unrestricted public send-mail endpoint.
- Provision an expiring, independently authorized installation enrollment tied to the registered email. Initial email OTP cannot depend on a previously verified cloud account; bootstrap must use separate constrained authorization. No arbitrary address entry, self-issued invitation or desktop master secret.
- Use scoped, revocable installation credentials with server-side recipient and permitted message-kind binding. Verify the existing owner and device when available. Password-reset requests need their own non-enumerating, rate-limited authorization design; never send local passwords or backup keys to the relay.
- Render approved templates and validate inputs, enforce per-installation and global limits, reject arbitrary recipient/CC/BCC/sender/attachment URL overrides, and retain minimal audit data. Disclose invoice PDF processing by the mail service and provider before enrollment.
- Implement atomic durable reservation of each owner/event identity before provider submission, retaining intent outside restored POS data. The provider adapter requires a reservation callback but does not supply the durable ledger. Uncertain results are held for review, never automatically resubmitted.
- Keep checkout's existing local outbox and replay evidence. No network calls inside sale or payment transactions. Integrate the managed transport only after authenticated status/preflight and verified owner binding; no silent fallback after a send attempt.
- Validate actual provider size and quota limits, verified sender/domain, secret rotation, monitoring and privacy retention. The 5 MiB adapter cap is an initial conservative design choice, not a provider limit. Do not discard oversized invoices or claim delivery.
- Verify registration OTP, welcome, password recovery, invoice PDFs, customer payments, full and partial returns and daily summaries on isolated staging accounts; simulate offline operation, rate exhaustion, duplicate requests, connection loss, restore and expired credentials. Test actual installed Windows offline billing and replacement-computer recovery before release.

## Internal ledger implementation

The migration `migrations/0001_delivery.sql` and module `delivery-ledger.mjs` define separate owner bindings, expiring/revocable hashed installation credentials, and durable owner/event reservations. The SQL checks live identity and consumes per-owner and global UTC-day quotas atomically before submission. All reserved, accepted and uncertain records count against quota. The deduplication key deliberately omits installation ID and owner revision to retain replay protection across credential replacement. A reserved record left by a crash is held for review and cannot be reclaimed. The ledger retains no invoice content, raw credential, OTP or provider response.

This is not a provisioning or verification API. Trusted administration must generate high-entropy 32-byte credentials, store only their hashes, independently establish the owner binding, and provision narrowly scoped verification or notification credentials. Verification credentials can only request owner verification; they cannot send business notifications or password resets. Promotion to verified status, OTP lifecycle, secure device enrollment, reactivation and password recovery remain unimplemented. Global quota must be supplied by trusted deployment configuration, never by a request. Event identities must be stable and derived from validated business records, not arbitrary caller-chosen retry IDs. Revocation is checked at reservation; a previously reserved in-flight provider request cannot be recalled. No live D1 migration or concurrent multi-instance cloud acceptance has been performed.

## Focused tests

```sh
node --test tests/managed-email-provider.test.mjs tests/managed-email-ledger.test.mjs
```

The test injects mock fetch and reservation functions, uses no credentials or network, and does not establish live provider delivery, durable reservation persistence, authorization, or deployment readiness.

The ledger tests require Node 22 with node:sqlite support. They execute the actual SQL through a local D1-shaped adapter, not a hosted D1 database. The five tests passed with no failures against migration blob e04d62417f96340383a82ea579af2db0cd17f008, module blob e70be318b8e7ffd122a0c26f28cc9a6ced6226d0, and test blob fabfaa0e96d0d8c22f8bb6e7d48e3019797fb4ee.
