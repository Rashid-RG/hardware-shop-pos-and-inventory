# Windows 1.0.49 TEST — invoice setup

The installed TEST client is pinned to the staging relay. Do not install it for live sales. No database migration is required beyond the 25 migrations for 1.0.48. Keep the existing production feed unchanged.

## Staging operator

Use a separate test mailbox controlled by the tester. Configure MAIL_TRUSTED_INVOICE_OWNER privately on the staging Worker with one exact, lowercase address. Never commit the address. Leave it unset for independent approval. Check the existing owner signup, invoice review, owner proof renewal, installation renewal, invoice mailbox, customer verification and customer financial flags, quotas and provider before a live test. Deploy matching Worker code and confirm that mail_invoice_authorize and mail_invoice_revoke are present.

This advance authorization applies only to a new request within ten minutes of the verified owner's code confirmation. It does not grant older pending requests. Remove the setting after onboarding. Removing it prevents new automatic approvals. Revoke an existing device separately if necessary.

## Desktop acceptance

1. On a disposable Windows TEST installation, verify the registered owner using the email code. Select automatic invoice setup during owner activation and confirm once with the administrator password. Check that the app reports Computer approved. Verify the opt-out on a separate fixture.
2. On a consenting test customer, save the exact address, invoice consent and evidence. Confirm the customer code once. Complete a new test sale with the tester's permission. Check exactly one original PDF, correct amounts, delivery history and no additional delivery on reprint or restart. Withdraw permission and confirm no sending on the next sale.
3. Close and restart with the original protected device credentials and delivery evidence. Check the scheduled proof and invoice status checks after recovery is complete. Missing credentials, changed identity, copied databases and incomplete history must remain on hold. A replacement installation requires independent recovery review and fresh consent.
4. Test the Windows 10 installer, backup restoration and offline billing before business release. Do not reuse staging credentials in production.
