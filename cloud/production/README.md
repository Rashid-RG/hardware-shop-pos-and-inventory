# Offline preparation for invoice delivery and account recovery

These two Worker entry points are for a future, separately approved rollout.
They are disabled by default. This change does not update a Windows installation,
contact a customer, deploy a Worker, or change the shared update feed.

## Prepare on a development machine

Use a dedicated HTTPS origin and a new, empty D1 database for each service.
The account broker needs a dedicated Google Web OAuth client. Supply only public
values in a private JSON file outside the checkout. Replace the example values.

```json
{
  "accountOrigin": "https://accounts.example.org",
  "invoiceOrigin": "https://invoices.example.org",
  "accountDatabaseId": "00000000-0000-4000-8000-000000000001",
  "invoiceDatabaseId": "00000000-0000-4000-8000-000000000002",
  "googleWebClientId": "replace-me.apps.googleusercontent.com",
  "namespaceIds": ["8101","8102","8103"]
}
```

For the free Cloudflare address option, replace both origin fields with
`"workersSubdomain": "your-account-label"`. Use the single account label from
Workers & Pages. Do not include dots, a Worker name or a URL. Keep the database
IDs, OAuth client and namespace IDs. The generator derives these two hosts.

* `ars-account-recovery-production.your-account-label.workers.dev`
* `ars-customer-invoices-production.your-account-label.workers.dev`

The free option sets `workers_dev` on both configurations. Deploying them later
would expose public URLs even while both services refuse requests. Preview URLs
remain disabled. The service checks its exact host and the separate database
binding. Changing the account label requires review and new bindings. Never
point the desktop at TEST or a preview as a fallback.

Use three unused rate limit namespace IDs for account requests, sensitive
account operations and mail, in that order. From the repository root run

```sh
node cloud/production/prepare.mjs ../public-settings.json ../offline-services
```

The command creates two local configurations referring to this checkout and
copies migrations into separate folders. Use a fresh output directory each time.
Keep the checkout at the reviewed commit. The initial migration refuses existing
application tables. Both the Worker flag and database switch start disabled.
Invoice dispatch also has a separate financial delivery switch. No DNS routes,
provider credentials or activation commands are generated.

## Review before any deployment

* Check availability of the exact Worker names and Google callback registration.
  Cloudflare recommends custom domains for business-critical services. Review
  free quotas, sender eligibility, delivery limits and Google OAuth requirements
  before depending on the free addresses. Keep offline keys and local billing
  available during provider outages. Stop if an upgrade would be required.
* Verify both database IDs, names, origins and cloud account independently.
  Never attach TEST databases, export TEST grants, or copy POS tables.
  Review the generated migration order, including 0000, against empty D1
  instances. SQLite rehearsals cannot establish hosted D1 compatibility.
* Account recovery uses the exact callback path `/v1/google/callback` on the
  account origin. Store `GOOGLE_CLIENT_SECRET` with that service only.
  Retain original Drive keys offline. Keep the independent recovery code
  offline as well. Google sign-in alone cannot authorize a device or restore.
* Invoice mail is restricted to one independently reviewed production setup.
  Bind `APPROVED_OWNER_EMAIL` and `APPROVED_SETUP_ID` privately. Use new,
  independent `MAIL_VERIFICATION_SECRET` and `MAIL_CUSTOMER_VERIFICATION_SECRET`
  values (32 random bytes each, base64url without padding), a dedicated
  `BREVO_API_KEY` and distinct verified `MAIL_SYSTEM_SENDER` and
  `MAIL_BUSINESS_SENDER` addresses. Review the sample quota of 20 per day.
  Do not enable trusted TEST approvals or owner moves.
* Validate the deployment on segregated infrastructure using approved test
  inboxes and disposable devices before any live use. A provider acknowledgment
  does not prove inbox receipt. Verify the rendered attachment and sender.
  Leave uncertain submissions for review. Never replay a sale.
* v1.0.52 has TEST-only managed delivery. A future desktop integration must use
  fresh production credentials and consent evidence, separate local identity and
  an explicit cutover for new posted sales. Do not repoint the TEST client or
  release its pending queue. No production desktop activation is included here.

## Desktop integration boundary

The v1.0.53 TEST package keeps the production protocols disabled. CI uses
synthetic profiles, temporary directories and simulated providers. No startup
path calls the enrollment routine.

For a future reviewed build, the invoice and recovery profiles derive separate
service addresses from the build's Cloudflare account label. The recovery
client rechecks the profile before each request and after reading the response.
Changing a service setting requires restarting and reviewing the configuration.

Invoice enrollment requires the original verified owner, an existing protected
registration for this database, independent device approval and explicit setup
confirmation. It creates a separate production-invoice-evidence directory once.
Opening it checks the installation, database, owner revision and activation time.
Missing or mismatched evidence pauses delivery. Preserve the directory for
review. Never copy TEST approvals or delete an existing directory to retry.
Withdrawals are retained locally even while sending is off.


The offline checkout module accepts only an explicit production setup with
TEST dispatch disabled. Call it only from the new-sale transaction after the
sale is posted. It requires fresh mailbox verification after activation.
Use a separate protected evidence directory bound to that setup and database.
The background worker selects only that setup's invoices. An interrupted
submission stays uncertain for manual review. No scheduler is installed here.

Recovery publication now reads the encrypted record back, checks its digest
and contents, and opens it locally before reporting success. If confirmation
fails, retry the same protected record. Do not generate replacement keys.
This verifies the encrypted keys only. A separate restore rehearsal still
needs a disposable environment.

## Independent operator review

`operator.mjs` contains parameterized SQL for a trusted administrative tool.
It has no network or public endpoint. Each statement must return exactly one
matching row. Stop and reconcile the actual record on any ambiguous result.
Keep codes out of terminals, chat, logs and version control. Use independent
random single-use codes and bind only the broker's `sha256(code)` result.

| Statement | Bind values in order |
| --- | --- |
| inviteFirstOwner | Invitation digest, new owner ID, verified email, account origin, account D1 ID |
| approveFirstDevice | New approval digest, independently confirmed pending request ID, owner ID, verified email, account origin, account D1 ID |
| approveInvoiceDevice | Unique review reference, approved setup ID, requested device ID, request time in Unix seconds, verified email, invoice origin, invoice D1 ID |

The initial owner invitation lasts ten minutes. The first device code lasts at
most five minutes. Approve additional devices from an existing authorized PC.
Lost or expired invitations require operator review. Do not clear history.
Run a replacement-device rehearsal with a separate Drive account and synthetic
keys. Verify that revocation blocks further reads. Protected key recovery never
authorizes replacement of the working database.

## Offline CI coverage

The PostgreSQL job uses a loopback CI database and temporary tables. It checks
the checkout queue, customer verification, local consent evidence, accounting
journal requirement, real PDF rendering, delivery ledger, withdrawal and lost
provider responses. Recovery uses synthetic Google identities, in-memory SQLite
and separate simulated device stores. No external provider token is required.

## Keeping the existing business email

The desktop invoice profile defaults to a managed business owner. For an
independently approved installation with an existing verified SMTP owner,
the explicit setting ARS_INVOICE_OWNER_TRANSPORT=smtp pins that owner type.
The desktop checks the original revision, email, administrator and exact user
creation time. It never switches the owner transport or uses SMTP credentials
for customer invoices. Switching owner types invalidates enrollment evidence.
Customer mail still needs separate device approval, customer consent and a
matching production setup. The review build keeps both services disabled.

During checkout the owner lookup uses the sale connection and the invoice
savepoint. A missing or mismatched owner skips the invoice job. No hosted
service is contacted by this lookup. A failed database rollback must still
stop the transaction for safety.

## v1.1.20 rollout checklist

The standard TEST build keeps staging credentials and behavior. A TEST update
alone will leave an unconfigured account service off. The following steps are
for a separate, reviewed release. Never put business IDs, credentials, backup
keys or environment files in a public update.

1. Prepare the two isolated services described above using the workersSubdomain
   routing option. Add `"recoveryProfile": "registered-v1"` to the private input
   for a new recovery database. Check migrations 0004 and 0005 before deployment.
   The renewal tables have historical TEST names. Only schema is shared. Use an
   empty database, new Google credentials and an independent random 32-byte
   base64url secret named `REGISTERED_RECOVERY_KEY`. Protect that key separately.
   Losing it can make the phone envelope unreadable. Keep both offline keys.
2. Export a separate candidate from the committed v1.1.20 TEST branch using
   `node scripts/prepare-desktop-service-review.mjs NEW_DIRECTORY PUBLIC_ACCOUNT_LABEL --service-1120`.
   This exports unsigned source. Review the package metadata, build it, test the
   Windows service configuration and sign a separate approved release before use.
   The normal review command still exports a disabled profile. Never modify a
   signed application directory. Remove staging overrides from the intended
   service environment and retain the original registration files separately.
3. After approval, enable only the required service and database switches.
   Recovery requires `RECOVERY_PHONE_ENABLED` and `DEVICE_AUTOMATION_ENABLED`
   on the broker, plus `ARS_ACCOUNT_BROKER_ENABLED` and
   `ARS_RECOVERY_PHONE_ENABLED` on the loopback Windows host. Use the literal
   value `true`. Omit all TEST switches. Use Backup & Recovery → This computer
   to request setup. Independently check the Google subject, verified email and
   displayed request on the intended PC. Bind `approveRecoverySetup` in order
   with owner ID, fresh random device UUID, request ID, email, Google subject,
   broker origin and database ID. A matching email alone grants nothing.
   The desktop receives a 30-day grant with renewal bounded to 180 days.
4. Verify an encrypted Drive backup. Under Phone recovery, scan the QR code on
   the original PC and confirm a fresh authenticator code. On a replacement,
   use the existing account flow with the same Google account and the local
   administrator password. Phone discovery grants read-only backup inspection.
   Run an isolated recovery test and check totals and uploads. Replacing live
   data and granting a replacement device full access remain separate decisions.
5. For customer invoices use a fresh approved setup UUID, the existing verified
   owner revision and a reviewed cutover time in Unix milliseconds. Set
   `ARS_INVOICE_SETUP_ID`, `ARS_INVOICE_OWNER_REVISION`,
   `ARS_INVOICE_ACTIVATED_AT` and `ARS_PRODUCTION_INVOICES_ENABLED=true`
   privately. Verify the production mailbox in My account → Business email,
   review the new device using approveInvoiceDevice, then enable invoice PDFs.
   The relay also requires `MAIL_CUSTOMER_FINANCIAL_ENABLED=true`. Check one
   consenting test customer's mailbox and verify a withdrawal before live use.
6. Optional owner notifications require a separate fresh UUID matching
   `APPROVED_NOTIFICATION_ID` on the relay and `ARS_OWNER_NOTIFICATION_ID`
   on the managed desktop. Enable `MAIL_OWNER_NOTIFICATIONS_ENABLED` and
   `ARS_PRODUCTION_OWNER_NOTIFICATIONS_ENABLED` only after approval. Check current
   enrollment and opt in separately. Earlier messages stay queued. Pause locally
   with the administrator password even during a provider outage. Resuming
   requires fresh consent and excludes messages from the pause period.
7. Pilot with a disposable installation. Interrupt and resume setup, check
   device renewal and revocation, disconnect the network and confirm billing
   remains available. In Billing & Invoices → Printer settings, test the loaded
   Epson form. Confirm a single page, 15 mm border, 100 mm ruler and paper feed.
   Check real hardware and inbox delivery separately from CI.
