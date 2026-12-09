# Protected owner email migration — implementation prerequisites

Status: not implemented. Ordinary administrator email edits are blocked until the protected migration is available. Do not market email changing or email-only recovery as complete.

## Observed dependencies

- `server.ts`: login and JWT authorization use the email and an authentication revision derived from user ID, email, role and password hash. The user ID must remain stable; it may originally have been generated from the email.
- `ars_business_email_owner`: ownership requires a matching user ID, creation time, email, and administrator role. Existing notification outbox records are scoped to the owner email. Delivery protection depends on the owner revision and installed database identity.
- Cloud account routes require a verified local owner and match local stored device credentials to the owner email. The broker identifies owners using Google subject plus email, device authorization and owner revision.
- `cloud/account-broker/worker.mjs`: recovery envelopes are bound to stable owner IDs and have explicit protection against replacement. A generic profile update cannot safely migrate this relationship.

## Required workflow

1. Require the existing unrestricted local administrator session and fresh current password. Verify current owner authority; do not allow role changes, generic user editing, or email-only proof to substitute for this.
2. Validate a unique target address. Prove control of the existing and target identities via distinct short-lived, rate-limited, single-use challenges. If the original identity is inaccessible, use a separately reviewed protected recovery workflow, not an unverified bypass.
3. Establish stable broker ownership and prove the replacement Google identity and continued read access to the original encrypted backup. Preserve owner ID, envelope, backup archive identity, recovery code and original Drive access. A mailbox verification alone is insufficient.
4. Stage a durable, idempotent migration record before changes spanning local PostgreSQL and the remote broker. Define safe retry, crash/restart reconciliation, expiry and compensation for every phase. Never report completion on only one successful side. Keep the existing login/recovery path usable until cutover is verified.
5. At verified cutover, maintain user IDs and business history; atomically reconcile local owner email/revision, auth sessions and credential invalidation. Fence old notification delivery; do not retarget historical pending invoice emails, replay messages or disclose them to an unverified address. Preserve audit evidence without OTPs, passwords or recovery secrets.
6. Require fresh sign-in and verify automatic notifications, backup recovery and the next daily backup. A cloud outage must not interrupt ordinary offline billing or force a partial identity cutover.

## Acceptance before enabling

- Invalid, expired, replayed or mismatched challenge; wrong password; duplicate target; unauthorized/scoped account.
- Attempts to mutate email via generic profile and user-management routes; review owner demotion/deletion and recovery paths for alternate identity changes.
- Existing and target account ownership, concurrent migration and backup, lost HTTP response, interrupted local/remote cutover, restart and exact retry.
- Historical invoices, customers, stock, accounting, audit and pending notifications preserved without cross-recipient disclosure.
- Actual authorized replacement-computer recovery from pre-migration and post-migration verified copies, including original Drive and encryption access.
- Offline billing during failed or unavailable migration; no automatic destructive database recovery.
- Local regression tests, cloud broker integration, installed Windows acceptance and final signed release CI.

This document is a design gate, not a claim that these workflows are implemented or tested. Central mail provisioning and account identity migration require separate work. No live credentials, email addresses, cloud records or operational databases were changed in this source-development batch.
