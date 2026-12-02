# Writer-loss incident reconciliation

RS Nextward / ARS Distributor

The runtime-local .ars-writer-loss.json marker blocks ordinary startup. The read-only inspection primitive classifies missing, valid and invalid evidence and returns a SHA-256 fingerprint for valid evidence. It never clears the marker or authorizes startup.

Before any future clearance procedure, confirm the previous server and outstanding database sessions are settled, verify the correct database identity and a recoverable backup, and reconcile the last affected invoices, payments, inventory movements and accounting postings against source records. A missing incident file alone is not proof of a safe shutdown. Do not automatically replay transactions or restore the database.

The inspection primitive is not a graphical recovery wizard or an authorization to resume trading. Native acceptance and controlled clearance remain pending.

## Artifact integrity inspection

Retain seven JSON evidence documents in writer-loss-evidence/<incident SHA-256>/<category>.json, where category is databaseIdentity, previousSession, recoverableBackup, invoices, payments, inventory or accounting. Each document must include schema: 1, incidentDigest and category, and its exact bytes must match the operator review fingerprint. The inspector rejects linked, missing, oversized, malformed or mismatched artifacts. Integrity is not proof of accounting correctness, database identity, backup recoverability or operator authority. No startup clearance is granted.

## Incident backup verification

The recoverableBackup artifact must additionally include archive (an ARS .dump basename) and archiveSha256. The inspector checks the matching archive in runtime/backups, rejects linked paths and validates existing backup checksums and applicable companion files. Archive integrity is not an isolated restore test or proof that the archive is the correct recovery point. No restore or startup clearance is granted.

## Isolated restore receipt contract

The incident receipt inspector expects isolated-restore-receipt.json in the incident evidence directory. It matches the incident and actual verified dump SHA-256, requires a separate PostgreSQL instance without a published port or live volume, checks reported counts for eight core tables and requires an upload archive check when applicable. A matching receipt is not independent proof that a restore executed. Existing Mint isolated restore tooling is the basis for a future receipt producer; the older Windows same-cluster restore utility does not qualify. No receipt producer, restore execution or startup clearance is enabled by this inspector.

## Combined recovery preflight

The read-only preflight composes incident inspection, evidence integrity, isolated restore receipt matching and database diagnostics. A matching preflight is not recovery authorization. Expected database identity must come from an independently trusted binding. Independent accounting reconciliation, continuous writer exclusion and operator authorization remain mandatory; no marker is cleared.

## Offline diagnostic command

Run from a trusted application installation with Node dependencies installed: `node scripts/writer-loss-offline-diagnostics.mjs <absolute-runtime-root> <database-name> <trusted-system-identifier> <trusted-database-oid>`. Use a previously independently verified database identity, not values taken from the database being investigated. Windows local port 5433 supports both legacy hardware_pos and installed hardware_pos_ars; Mint local port 5434 supports hardware_pos_ars. The Windows graphical recovery center verifies the registered permanent runtime when present and checks the retained database binding before read-only diagnostics. Output is JSON without credentials. Exit zero means the preflight observations matched, not permission to restart. No incident clearance or server startup is performed.

## Graphical isolated backup test
The desktop Recovery Center allows selection of an existing registered-runtime backup and a separate-instance restore test after explicit confirmation. This records a standalone incident-linked test observation (not the formal isolated restore receipt), checks archive integrity before and after testing, retains all previous backups, and never restores the operational database or authorizes startup. Windows startup routes retained writer-loss evidence to the Recovery Center before launching the POS. Both graphical paths require physical acceptance. Formal reconciliation, review and authorized restart remain separate release blockers.

## Graphical incident review preparation
Windows and Mint Recovery Center can collect actual operator findings against original invoices, payments, inventory, accounting and previous session evidence, verify the registered database identity and observe no remaining database activity, bind the chosen checksum-verified archive, and write the seven incident artifacts and operator review. This is attestation and read-only database observation, not independent proof or continuous writer exclusion. Existing evidence is never overwritten. An interrupted preparation retains its partial evidence for support review. The formal isolated restore receipt, independent review and live authorization are still required.

## Graphical formal review verification
The Verify review and backup action revalidates the incident and operator artifacts, performs the existing formal isolated restore when no receipt exists, retains a review request and a unified read-only reconciliation snapshot. Reopening after completed stages revalidates them instead of overwriting. An invalid/stale receipt, request, snapshot or interrupted restore attempt remains a support blocker. No live restore, marker clearance or startup authorization occurs. Independent review, controlled shutdown and restart remain separate requirements.

## Graphical independent administrator review
Both desktops can inspect the retained reconciliation snapshot and request two distinct existing global Super Admin credentials and an independent original-record review reference. Credentials are sent through standard input rather than command arguments, and are not written to review artifacts. Matching evidence and fresh credentials are checked before recording acceptance. An already recorded matching decision can be revalidated, never overwritten. The protected observation temporarily holds the database handoff, writer and transaction fence locks, then releases them. This is not live recovery authorization, does not prove independence of the people, and does not clear the incident. A single-admin installation cannot complete this dual-account review; a safe support-assisted policy remains necessary. Physical testing required.

## Protected incident session drain (Windows)
A separate authenticated desktop pipe request can drain the server's pool and close its dedicated writer session after stopping new requests, scheduled work and update download work. It requires a retained incident matching the running process and preserves that incident and desktop instance record. A distinct exit status 23 and durable drain observation are never ordinary maintenance success. No forced termination or PostgreSQL stop is permitted. The observation does not prove all business operations are reconciled or that other database sessions are absent. The existing offline diagnostics must independently inspect activity. Linux startup guard and service restart suppression recognize retained incident/drain evidence, but its graphical drain invocation remains pending. Older installed builds do not support this protocol. Physical testing is required.

## Mint protected incident drain
The recovery window requests a same-user managed service drain through a retained request file bound to the exact incident digest and service PID. The server independently checks desktop identity, request ownership and its actual runtime, stops admission, drains its pool, closes the writer and writes the separate drain observation before exiting with status 23. The helper verifies the installed service definition, restart suppression, exact process identity and observed exit, then retains all evidence. No service kill, forced termination, database stop or startup authorization. Requests and receipts block subsequent startup. Legacy release-local incidents can be drained but require separately verified migration/review before live clearance; the current recovery diagnostics still expect the permanent runtime. Native acceptance and authorized restart remain pending.

## Durable writer incident closure transaction (internal; activation locked)
A new runtime-local `.ars-writer-recovery-pending.json` hold blocks ordinary and update startup throughout any closure. The internal closure engine inventories the exact incident, drain and review records, copies their original bytes to an incident-specific archive, verifies the copies and retains a restart decision before removing live evidence. The hold is removed last, only after the protected scope rechecks native shutdown, installation, full final backup, reconciliation and exclusive database ownership. Any interruption or mismatch retains the hold and original archived evidence; no automatic resume of a partially closed incident. A compiled policy disables the live entry point until native adapters, independent authorization, full backup/row comparison and physical acceptance are verified. The filesystem transaction is exercised separately with isolated fixtures; it does not independently authenticate live business recovery. No live restore or process launch is performed by this engine.

## Full row comparison before incident closure
The internal comparison worker restores the incident-bound database and uploads archive in an isolated instance, computes SHA-256 and counts for every public table, and compares them to the registered live database under the dedicated maintenance session and SHARE table locks. Matching counts alone are insufficient; a changed row with the same count is rejected. The comparison is read-only with respect to business data; results are observations, not financial certification or authority to clear the incident. A stale backup must be replaced by a newly verified backup through the controlled workflow. Native final-backup creation, GUI integration, closure authorization and physical acceptance remain separate tasks.
