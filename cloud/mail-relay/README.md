# ARS managed transactional mail relay

Status: provider adapter implemented and five mocked provider tests passed against matching Git blobs. No service endpoint or desktop integration is enabled. Existing protected SMTP remains unchanged.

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

## Focused test

```sh
node --test tests/managed-email-provider.test.mjs
```

The test injects mock fetch and reservation functions, uses no credentials or network, and does not establish live provider delivery, durable reservation persistence, authorization, or deployment readiness.
