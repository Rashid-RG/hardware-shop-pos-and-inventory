# Windows 1.0.48 TEST invoice permissions

Keep production and the public update feed unchanged. Use disposable customer data and test mailboxes controlled by consenting testers.

## Staging operator

1. Back up the staging relay database. Confirm the first 24 migrations and apply only the pending migration, 20261225_invoice_mailbox.sql. Verify the mail_invoice_mailbox_confirm trigger. Existing approvals are unchanged.
2. Deploy the matching staging worker with MAIL_INVOICE_MAILBOX_ENABLED initially off. Check the existing invoice review, customer verification, financial invoice, provider, secret and quota settings. Set MAIL_INVOICE_MAILBOX_ENABLED to true only for the approved TEST rollout. Turning it off stops this enrollment flow. Existing grants require separate revocation.
3. Install the signed TEST desktop after CI passes. On the Dell, request invoice delivery once under My account → Business email. Review the business device independently before allowing any customer code requests. Owner notifications remain separate.

## Acceptance checks

- A computer without approval must be unable to enroll an address. For a new setup with preferences only, confirm the fresh mailbox checks. Missing evidence for prior sends, verifications or an existing device requires review.
- Save the exact customer email, Invoice PDF preference and permission evidence once. Keep existing saved preferences. Select Send verification code. Confirm the customer agreed to invoice PDFs. Enter the six digits within ten minutes. Check that invoice permission is confirmed. Never share codes or credentials in support requests.
- Check refusal of wrong and expired codes, repeat requests during cooldown, and revoked permissions. Changed or previously approved addresses can require separate review. Do not delete approval history.
- With explicit tester authorization, complete one new test sale and verify exactly one original PDF and the delivery history. Check that reprints and previous sales cause no extra delivery. Withdraw permission and verify future sales cannot send. Verify a clean close and reopen on the Dell.
