# Email acceptance — owner identity and dual sender release candidate

This is a testing checklist, not production approval. The existing installation and live database must remain untouched during source testing.

## Source checks

Use Node 22 or 24 and run npm ci, npm run test:email, npm run lint, npm run build. The email command selects 55 existing test files covering owner verification, system notifications, queue protection, customer consent, managed relay, and normalized hydration. The existing full CI remains mandatory. Run the first-admin PostgreSQL integration in an isolated hardware_pos_ci database only.

## Installed owner acceptance

- Verify the current installed database and local backup are healthy. Retain original notification protection evidence.
- Apply only a signed, reviewed update after backup and recovery admission. Confirm exact owner timestamp repair requires fresh password and OTP; no account recreation or direct database edit.
- Check provider acceptance and actual inbox receipt separately. Test system and business sender headers using two independently verified Brevo sender addresses. An old single sender configuration must still operate.
- Confirm a recorded invoice, payment and refund trigger only the intended owner notification; a repeated event or uncertain delivery must not resend automatically.
- Verify successful local backup and encrypted cloud backup notification wording against actual checksum/upload evidence. Test failures only in isolation. A verified backup is not a verified restore.
- Confirm update availability and failed preparation messages do not imply successful installation.

## Customer automation — isolated staging only

- Use a disposable named customer, independently controlled test mailbox and synthetic business data.
- Record consent for the exact customer, shop, address and revision, complete independent hosted approval and mailbox verification, then review the exact notification permissions.
- Exercise invoice PDF, payment receipts, quotation PDF, upcoming/due/overdue reminders, monthly statement, cheque status, settlement and refund/return notices. Verify amounts, document references, dates and recipient before evaluating inbox delivery.
- Test address changes, consent withdrawal, missing authorization, wrong shop, restart and ambiguous provider responses; these must not produce unauthorized or duplicate delivery.
- Check customer history filters and status counts against the latest 50 records. Provider acceptance is not inbox confirmation, and held or uncertain records must not be automatically resent.
- No production enablement follows from source tests alone. Hosted configuration, actual isolated delivery and recovery evidence, reviewed permissions, and release approval remain required.
