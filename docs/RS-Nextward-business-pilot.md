# RS Nextward ERP – independent business rehearsal

**TEST only. Do not use with a customer database or real signing credentials.** The pilot does not change the installed Windows or Mint database, existing backup schedule, login or license status.

## What is exercised

- The disposable PostgreSQL CI job creates two businesses using the same name, owner email and branch ID. Each gets a random identifier, database, restricted database owner, private runtime directories, session secret and backup key. The database name, login and runtime must agree. A business is not a shop profile.
- A short-lived Ed25519 issuer exists only in test memory. Each offline grant binds the TEST product, business ID, serial and validity period. The preloaded path verifies a grant before provisioning and again at registration. The pending path provisions an empty CI database with only an issuer public key; first registration stays locked until a valid grant is supplied. Issuer keys are never accepted from a license file. This is not a production activation or subscription check.
- Tests reject cross-business connections and bearer tokens and verify independent customer rows, logo and upload paths. A custom PostgreSQL dump is encrypted using AES-256-GCM with an authenticated business identity. A simulated shared store returns the downloaded copy, which is checked before restore into an empty third database. The other business is checked again.
- The managed Windows adapter requires the original encrypted Drive configuration, matching owner and stable Google account identity. It uses the separate ars-encrypted:rsn-test/v1 namespace, immutable copies and verified downloads. It does not automatically run from the desktop or inspect the installed daily folder. Neither CI nor local tests connect to a live Google account.

## First-run activation

Dedicated TEST workspaces check the saved grant before first administrator registration. A verified grant goes straight to business setup. If it is missing or expired, choose the original signed JSON file (up to 8 KB). The server checks its signature, business, dates and TEST channel using only the public key supplied by the disposable provisioner. Do not upload a private key. If the installation cannot verify licenses, contact the installer rather than changing configuration.

The local setup endpoint closes when the first account exists. Existing installations without a dedicated pilot identity do not see this flow. No grant is required for subsequent sign-in, billing or recovery of an established database. The license file is separate from the database; if setup is interrupted, reopen the app to recheck its saved state.

## Offline owner workflow (TEST only)

1. On the owner workstation, use Node.js 22 or 24 in the source checkout. Run `node owner-tools/issue-pilot-license.mjs init <new-private-folder>` **once**. Use a new folder outside the repository, on protected local storage, not a shared or synchronized folder. Choose a unique passphrase at the hidden prompts. Keep a protected offline backup of the encrypted PEM and the passphrase separately. Never send either to a customer or commit them.
2. Only the public verification key belongs on a dedicated pilot runtime. The automated CI rehearsal uses a temporary issuer, not your own issuer. A request from a different issuer will not work. The standard desktop installer has not been connected to this provisioner.
3. On the pending activation screen, choose **Download license request**. Send that JSON privately to the owner. It contains only product, channel, schema, business identifier and public-key fingerprint. It is not evidence of payment or ownership.
4. Independently verify the customer's identity and entitlement, then run `node owner-tools/issue-pilot-license.mjs issue <private-folder> <request.json> <days>` with an integer of 1–365 days. Store the request outside the repository. Check the business ID and duration before typing ISSUE. Send only the resulting RSN-TEST JSON to that business.
5. The customer chooses **Choose license file**. The local server verifies it before displaying business setup. This only controls first setup; expiry does not disable previously registered workspaces. Never use the application's release signing key.

## Reproduce without customer data

Run the following in a disposable checkout with locked dependencies installed:

    node --test tests/business-database.test.mjs tests/business-commercial.test.mjs
    node --test tests/business-rclone.integration.mjs

The second command requires rclone on Linux. It creates and removes a private local crypt backend; no Google credentials are needed. For PostgreSQL use the **Two businesses and isolated encrypted restore** step in GitHub Actions. The provisioning fixture is deliberately limited to the local disposable Linux CI service. Do not point it at an installation.

## Release gates still open

1. Select a production licensing policy and independently pin a production public verification key. Keep signing authority offline, outside the public repository. Do not use a TEST grant for a customer.
2. Provision OS-level isolation, durable credential protection and separately recoverable backup keys before enabling customer installation. TEST keys are destroyed after rehearsal. The test envelope is for small database dumps only (64 MiB); it is not a complete installed file backup.
3. Validate authorized Google Drive upload, offline recovery, key recovery and complete restore including attachments against disposable accounts. Email alone is never proof of ownership. Do not overwrite a live database.
4. Run clean install, restart, printing, update, rollback and restore acceptance on the intended Windows versions. Preserve existing data and do not sign, install or distribute the TEST pilot.

## Optional fresh Windows registration rehearsal

On a trusted owner workstation with Node, initialize a disposable TEST issuer
once with `node owner-tools/issue-pilot-license.mjs init <new-private-folder>`.
Use a private, offline location outside the checkout. Back up the passphrase
separately. Never copy the private PEM or passphrase to the package builder.

For a controlled TEST build only, append
`--test-issuer-file <path-to-rsn-test-public.txt>` to the existing
scripts/package-shop-pilot.py command. Only the public SPKI goes into the
manifest. Verify the package checksum independently. Ordinary CI packages
omit this option. Fresh Windows setup creates a random installation ID and
pins the public issuer in the protected configuration. This is one business
per installation, not multiple isolated databases on one PC. Existing setups
and recovery paths do not enroll. Keep the original configuration for recovery.

1. At first registration, download the request. Confirm the business ID and
   customer independently; the request itself is not proof of ownership.
2. On the owner PC open `./owner-tools/License-Manager.ps1` in Windows
   PowerShell. Select the issuer folder and request outside the checkout.
   Enter 1-365 days and the passphrase. Review the business and issuer before
   confirming. Cancel if either differs.
3. Send only the newly generated RSN-TEST JSON next to the request. Import
   it on the setup screen, then complete first registration.

The validity period gates initial registration only. No ongoing subscription
checks, automatic renewals, production activation, or protection against a
local administrator changing the installation are provided.
