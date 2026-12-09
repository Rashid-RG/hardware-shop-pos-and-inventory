# ARS Distributors — Windows cloud recovery acceptance
Prepared 2026-12-09 for v1.0.12 development. This is a test plan, not a passed acceptance report. No production activation is approved. Keep the existing cloudSelectionEnabled=false policy, all native protection checks, and existing regression suites unchanged.

## 1. Evidence and execution boundaries

| Layer | What it verifies | State for this candidate |
| --- | --- | --- |
| Focused source regression | Discovery, identity, migration, retained evidence, simulated stage and terminal failure | Some earlier isolated tests passed; current combined suite pending |
| Focused integration workflow | Actual disposable PostgreSQL selection/rollback, TypeScript/build, native DPAPI and Windows mutex/stopped boundary | Latest complete run pending |
| Installed Windows recovery lab | Actual signed installed release, protected restore and rollback, interrupted recovery, verified native restart | Pending; requires isolated registered Windows lab and reviewed test harness |
| Hosted staging | Original Google account, device approval, encrypted backup storage, email and recovery authorization | Pending |
| Production | Explicit owner approval of final immutable artifact and evidence | Disabled |

Existing workflow: .github/workflows/v1.0.12-integration.yml. It is dispatched explicitly or by a change to its own workflow file. Do not edit it simply to run routine development checks. The existing native gate test (tests/windows-cloud-native-gate.acceptance.mjs) verifies the actual Windows mutex, stopped-process rejection, and disabled activation policy on a GitHub-hosted Windows runner. It does not restore the operational database. The disposable cutover test (tests/cloud-recovery-database-switch.test.mjs) is separately guarded for the runner-only PostgreSQL fixture on port 55439. Never repoint that test at a shop database.

## 2. Focused regression command

Use Node 22 in a checked-out development workspace with the lockfile dependencies installed using npm ci. Run the following additive batch, not the full CI repeatedly. It complements rather than replaces the older workflow suite. These are source/module tests, not an installed activation rehearsal.

```powershell
node --test tests/managed-email-recovery-delivery.test.mjs tests/managed-password-recovery-route-contract.test.mjs tests/managed-email-operator-invite.test.mjs tests/managed-email-enrollment-lifecycle.test.mjs tests/account-recovery-discovery.test.mjs tests/cloud-recovery-guided.test.mjs tests/cloud-cutover-terminal-acknowledgement.test.mjs tests/cloud-recovery-readiness-resume.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'Focused account and recovery tests failed.' }
npm run lint
if ($LASTEXITCODE -ne 0) { throw 'TypeScript validation failed.' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Application build failed.' }
```

Before final acceptance, ensure all the newly added regression tests above are also covered by the consolidated verification plan. POSIX invitation filesystem tests require Linux/POSIX; do not count skipped Windows cases as passing. Do not modify any existing test to make it pass. Correct failures at their root cause.

## 3. Prepare the disposable installed lab

- Use separate disposable Windows VMs or dedicated test PCs, with isolated Docker storage, a dedicated staging broker/mail relay, and synthetic accounts and records only. Take VM snapshots before each destructive scenario. Do not use the father's shop PC, its database or business Drive.
- Record the exact source commit, package version, signed installer SHA-256, publisher verification, Windows build, Docker engine/context/container, original and selected release identity, and initial registered database system identifier/OID. Keep secret credentials, recovery codes, URLs with tokens, and unredacted configuration out of the report.
- Install through the actual supported Windows installer and check that the original native maintenance toolkit and any selected release are manifest-matched. No manual editing of registration or control markers.
- Establish fixture A (cloud source) and fixture B (destination) with distinct synthetic product codes, customers, credit/payments, invoice sequences, quotation, invoice draft, stock movements, cheque, purchase/receiving and uploaded product image. Include a later local transaction in B not in A. Record expected counts, all public-table fingerprints and portable catalog/sequence evidence, ledger balances, stock quantities, invoice number and uploads fingerprint. Preserve the initial state of both fixtures and an independently verified rollback archive.
- Use the authorized Google/Drive staging account, approved device and saved private recovery code. Verify a complete v2 archive with uploads and source manifest exists. No production data or tokens may be uploaded.

## 4. Scenario matrix — all pending

Record PASS, FAIL or BLOCKED for each case, with exact candidate and retained evidence. A failed or unexecuted required case is not a pass.

| ID | Action / fault | Required result |
| --- | --- | --- |
| CR01 | Fresh replacement account connection, correct code and original Drive | Read-only scope and matching permission ID; newest complete-format backup suggested; no upload/schedule activation or local data modification |
| CR02 | Wrong account/code, revoked device, changed owner, expired selection or newer backup appears | Refuse automatic preparation; no substitute archive or local writes |
| CR03 | Ambiguous dates, newest database-only/legacy copy, corrupt archive/manifest, interrupted network | Review or fail closed; retain copies/evidence; no operational restoration |
| CR04 | Prepare recognized candidate | Download exact stem, verify checksum and source fingerprints, isolate restore, compare uploaded files and review target; B remains unchanged |
| CR05 | Request protected recovery and discover it in actual Maintenance Center with production gate disabled | One unclaimed request matches copy/drill/target; no shutdown or live restore; duplicate or ambiguous requests cannot auto-select |
| CR06 | Valid protected cutover and successful isolated candidate readiness in lab | Original database, uploads and rollback archive preserved; registered OID matches candidate; no concurrent business sessions; durable journal and private child exit/writer reclaim verified before closure |
| CR07 | Candidate validation/readiness failure with confirmed child exit and retained protection | Automatically select original database, uploads and registration; verify B including later transaction; candidate retained, old data not overwritten; reopen only after original protected readiness passes |
| CR08 | Original readiness fails or child exit/cluster lock cannot be proved | Retain maintenance hold; no automatic restart, forced process termination, blind rollback or marker deletion |
| CR09 | Interrupt during database/upload/binding selection or terminal journal publication | Reinspect exact protected journal, safely roll back when allowed; invalid/uncertain protection remains blocked; no duplicate forward cutover |
| CR10 | Interrupt after readiness admission closes but before completion receipt | Match unique attempt to terminal digest, revalidate original spawn/stop/closed-admission evidence, reuse without second child; incomplete or ambiguous evidence remains blocked |
| CR11 | Interrupt during protected restart closure / marker removal | Resume only through exact retained authorization and verified database identity; never manufacture or clear evidence manually |
| CR12 | After verified operational restart | Actual /api/health and /api/ready, local login, one synthetic invoice and persistence across normal close/reopen; compare active data to selected fixture and retain original/candidate evidence |
| CR13 | Post-recovery backup continuity | Read-only connection still blocks upload. Writable reconnection, safe retention and daily backup scheduling must be independently supported and accepted before claiming full automatic daily backup continuity |
| CR14 | Reinstall/new PC with original device unavailable | Explicit trusted replacement approval and saved recovery code; do not weaken owner approval or promise email-only recovery |

## 5. Protected execution and stop conditions

Use CR01–CR05 with the normal disabled release policy. CR06–CR12 require a reviewed disposable installed Windows acceptance harness that invokes the existing internal coordinator under its real native mutex, exact registered Docker/PostgreSQL identity, graceful shutdown, maintenance/table fences, retained rollback, and protected readiness scopes. That complete lab harness has not been verified or supplied here. Do not simply flip cloudSelectionEnabled, edit a signed installation, set fake production flags, inject faults into a shop database, or run mutation commands against an actual installation. Until the isolated lab path exists and passes, record CR06–CR12 as BLOCKED.

The existing maintenance handoff is non-authorizing. For a real lab cutover, capture before/after database selection, upload fingerprint, registration pairing, journal terminal, closed admission, stopped-child proof, original and candidate archive identities, rollback outcome and actual operational restart. A successful protected readiness result is not the same as operational readiness. If any identity, checksum, journal, native exclusion, writer ownership or child-exit observation is uncertain, stop and preserve the hold and all evidence. Do not retry a claimed request as new work.

## 6. Acceptance record template

- Candidate commit / package / installer SHA-256 / signature:
- Isolated VM or PC identity / Windows / Docker:
- Fixture A and B expected record and fingerprint evidence:
- Focused regression command output / CI run IDs:
- CR01–CR14 individual result, observation, redacted evidence location:
- Remaining blocker / corrective commit / rerun result:
- Independent reviewer and owner decision:

Release criterion: the complete candidate must pass applicable focused and full CI, supported installed recovery/rollback/restart acceptance, hosted staging, and normal daily business acceptance. Only then review an explicit production activation change on a new immutable signed candidate. Do not claim automatic email-only recovery or completed production readiness from this document. Retain all backups and evidence until independent approval.
