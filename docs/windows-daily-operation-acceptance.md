# Windows daily-operation acceptance — stability batch

These source changes do not authorize live activation or a recovery marker reset.
Run on a registered Windows acceptance installation using synthetic transactions.
Record the build, Windows version, display resolution/scaling, actual observations and incident evidence.

- Open Maintenance Center from Start menu and desktop shortcut without typing commands.
- Open Recovery Center at 100%, 125%, 150% scaling and 1366x768; all actions must be reachable by scroll and keyboard. Confirm stop-for-review still uses protected incident drain.
- Idle sleep/wake, including repeated overnight sleep; check health, readiness, sign-in, then one synthetic invoice.
- Sleep during an in-flight synthetic mutation: never silently retry, never clear uncertain-operation evidence; reconcile the original transaction.
- Close, reopen, logout/login, restart Windows; confirm shutdown acknowledgement and database readiness.
- Verify update download and activation, backup, rollback and interrupted-update recovery with database identity and record comparisons.

The sleep/resume root cause must be confirmed from incident evidence. Diagnostic GETs do not write business records and must not invalidate a healthy session checkpoint solely because readiness is temporarily unavailable. Loss of writer ownership and ambiguous mutations remain fail-closed. Automatic reacquisition of a lost writer session is not implemented by this batch.

## Second stability batch
- Registered desktop clock gaps pause new business requests and background jobs pending verified ownership of the same PostgreSQL session.
- Readiness and watchdog reads share one in-flight diagnostic verification per client, with the existing bounded idle retry. Transaction admission/commit fencing is unchanged.
- A lost or changed writer session, unverified ownership, uncertain mutation, or invalid evidence still fails closed; no automatic lease reacquisition is claimed.
- Ordinary shutdown cannot report exit 0 if its durable desktop checkpoint fails to settle. The native host distinguishes incident review from missing acknowledgement and offers to open the recovery center outside Windows session ending.
- Physical Windows tests still required: overnight sleep with a live writer, actual terminated writer, concurrent mutations, sleep during commit, resume while a readiness poll is in flight, clock adjustment, Windows restart, native close/reopen, and update rollback.

## Third stability batch
- Native Maintenance Center update flow accepts one explicit confirmation, then independently checks the current signed offer, downloads/stages/builds if needed, and invokes the existing protected coordinator only after preparation succeeds.
- Existing staged source is revalidated by the signed build preparation tool. Existing prepared directories are never treated as trusted by their presence: the installed coordinator still validates release provenance before shutdown.
- Test clean preparation, staged resume, already prepared release, changed feed, invalid signature, missing dependencies, competing browser preparation, cancellation, successful update, candidate failure/rollback and interrupted recovery on registered Windows.
- This is a Windows candidate, not approval to modify the live feed or bypass existing incident recovery. Genuine writer-session loss remains a separately protected case.

## Fourth stability batch — restart and recovery navigation
- Same-boot ordinary restart is eligible only after a durable drained checkpoint, absent previous PID, no port-3000 listener, unchanged registered binding and existing protected database exclusion checks. Earlier-boot verification remains intact. Writer incidents and maintenance markers still block ordinary restart.
- The Recovery Center runs diagnostics after a verified incident drain; original reconciliation gates remain.
- Real writer-loss automatic resumption remains unimplemented. Do not reuse a stale in-memory application after a lost lease.

- Writer-loss observation now records whether the exact durable checkpoint was idle, with no known active mutation, before invalidation. Observation is bound to the existing incident digest. Missing, changed or uncertain evidence remains unknown. It does not grant startup or recovery.

## Fifth stability batch — diagnostic isolation and retained idle evidence
- Ordinary registered Windows readiness uses a fresh ownership verification on the dedicated writer rather than opening a fenced business-pool transaction. Non-desktop, update handoff and recovery modes keep the existing pool probe. A successful diagnostic does not assert that all future business queries will succeed; actual mutations retain their existing admission and commit fences.
- Requests refused before business admission because of shutdown or an existing incident no longer create durable business activity. The later guards remain as protection against state changes while parsing or queueing.
- An idle writer-loss observation retains the exact checkpoint bytes with a verified SHA-256, sequence, idle phase and PID. Older digest-only observations and tampered data are not proof of settled work. No incident clearance, new writer lease or startup authorization is granted.
- Test repeated idle readiness polls, loss during a poll versus during a mutation, legacy/updated/recovery mode pool probes, and changed evidence. Automatic genuine writer-loss recovery still requires a protected fresh-start handoff.

## Sixth stability batch — protected idle incident review
- After a verified incident drain, the recovery UI can independently check the retained idle checkpoint, registered executable/configuration/database binding, native stopped process, and exclusive database maintenance/table locks. This is a non-authorizing observation only, not a replacement for reconciliation or signed approval.
- Missing idle evidence (including older v1.0.4 incidents), changed bindings, active sessions and interrupted writes stay blocked. Native execution, full CI and production recovery acceptance are still required. The compiled live closure policy remains disabled.

## Seventh stability batch — retained protected comparison baseline
- The drained-idle reviewer fingerprints all public tables, the expanded public catalog and sequences, and uploaded files under its existing protected scope. It retains an incident-bound digest/count receipt only after the protected observation succeeds; subsequent reviews compare rather than replace the receipt. A mismatch blocks the review. The receipt is a post-drain observation, not a pre-incident balance or proof of accounting reconciliation, and does not authorize startup.
- Native execution and a real isolated restart/reconciliation rehearsal are still required before any live incident closure policy is changed.

## Eighth stability batch — protected business-data reload rehearsal
- Corrected the native incident-stop adapter to pass its required incidentDigest and PID fields.
- The stopped idle-incident reviewer invokes the built application's existing 18-query read-only reconstruction under the maintenance table fence. Database/catalog/sequence/upload fingerprints are compared before and after; the incident, loader bytes, native mutex and database binding must remain unchanged. A digest-only hydration receipt is retained and cannot be silently overwritten. No live data are published, no listener starts, and no startup or recovery authorization is created.
- A native scope that never executes the review is rejected. Physical Windows and isolated PostgreSQL verification remain required. Live closure policy is unchanged; full automatic genuine writer-loss recovery is not complete.

## Ninth stability batch — automatic incident navigation
- The ordinary registered Windows launcher distinguishes retryable readiness with an independently matched retained writer incident from transient readiness failure. In both fresh-start and existing-process wait loops, it rechecks the exact native process/control/listener identity, releases the launcher mutex and opens Recovery Center. The update coordinator readiness semantics are unchanged. No process is stopped or started by this routing decision; no incident is cleared.
- Unmatched, absent and invalid evidence cannot select recovery navigation or authorize billing. Actual Windows acceptance remains outstanding.

## Tenth stability batch — Maintenance Center shortcut reliability
- The existing shortcut target/registration and original trusted maintenance toolkit location are unchanged. The VBS launcher uses an explicit Windows PowerShell STA command, waits for the result, and reports failure instead of disappearing silently. No console is required for routine operation.
- Initialization, script imports and menu routing now share one error handler. A separate window-only named mutex prevents duplicate maintenance menus without holding the POS launcher/database locks. The normal menu paints before its bounded local readiness probe and displays a fallback if its summary cannot be read. Existing interrupted-update and per-action safety checks remain in place.
- Acceptance: launch from the actual registered Start menu shortcut on fresh Windows installations and after an update, with POS running/stopped, after reboot, offline, at common DPI settings, double-click twice, simulate missing helper/invalid runtime in an isolated fixture. Verify an explicit graphical error rather than a silent failure. Original installed toolkits are not automatically replaced by a source commit; test the signed installer and supported update path before claiming the shortcut is fixed.

## Eleventh stability batch — shortcut delivery acceptance
- Windows CI now invokes the actual checked-in VBS using a round-tripped shortcut's target, arguments and working directory in a disposable path containing spaces. The fixture verifies Windows PowerShell STA and directory identity, with no access to the installed POS or database. This is a launcher-chain smoke test, not proof of real graphical startup on a shop PC.
- All new stability unit suites are explicitly included in the existing Windows acceptance script. Signed native update preparation refuses missing maintenance components; the Python signing suite checks every required inventory entry. The local readiness summary has a bounded response-stream timeout.
- The original registered toolkit is retained across ordinary release switches. No unsupported toolkit migration or shortcut replacement is enabled. Fresh install and existing-installation shortcut repair remain separate physical Windows acceptance requirements; do not claim update delivery fixes the old launcher until a supported migration is verified.

## Twelfth stability batch — access from the updated native desktop
- The signed selected Windows native host now offers a Maintenance Center menu on the main POS window. Its graphical bridge resolves the registered original installation, verifies permanent runtime registration, full installation identity and the original maintenance entry's manifest hash, then opens the original trusted toolkit in an explicit STA PowerShell process without a console. It clears inherited runtime and Node injection variables; no original files, shortcuts or evidence are replaced. The original UI retains all update, backup and incident gates. A visible progress form covers the potentially slow original-identity verification.
- This is an additional no-command-line access path, not a migration of the original shortcut or toolkit. If the original tools cannot be verified, the bridge must fail closed. It cannot repair a pre-existing incident or an installation that cannot open its POS at all. Existing shortcut migration remains a separate release blocker. Test on an installed selected release, with the original script working and VBS shortcut failing, during update and after rollback, and with invalid registration or package bytes. Native Windows build and actual graphical acceptance remain required.

## Thirteenth stability batch — direct shortcut repair from existing-installation Setup
- The next signed setup package offers a distinct 'ARS Maintenance Center (Direct)' Start menu shortcut for an existing verified permanent installation. It points explicitly to Windows PowerShell STA and the original manifest-matched maintenance script, bypassing the original VBS chain without modifying the registered shortcut or its evidence. No POS startup or database mutation is performed. Matching direct shortcuts are reused; collisions are refused, never overwritten.
- Native COM fixture checks creation, idempotency and collision protection in a temporary directory. Existing-installation setup is still blocked from installing over business data. Unverified registration or toolkit remains on the existing protected diagnostic route. Actual Windows launch and the signed setup repair experience must be tested. This bypass does not repair an internally failing old maintenance script, and does not migrate the original toolkit.

## Fourteenth stability batch — fresh exclusive-session observations
- Ordinary desktop restart review and the drained idle-incident rehearsal now refresh PostgreSQL's statistics snapshot and check full activity visibility, other client backends and prepared transactions at every strict review boundary, in addition to the existing writer, gate and table fence checks. A later conflicting observation or lost lock rejects the review. Other maintenance scopes retain their existing rules. These observations do not prove absence between samples and are not a new restart authorization; the existing locks and independent startup gates remain mandatory.
- Local unit tests exercise late conflicts, unavailable visibility, cancellation, lost fence and successful repeated checks. Add real PostgreSQL and Windows acceptance of the exact review path before enabling live incident closure.

## Fifteenth stability batch — real PostgreSQL exclusion acceptance
- Pre-commit writer ownership now requires exactly one affirmative row, and any failed commit ownership boundary invalidates the durable desktop checkpoint before retaining the writer incident. No idle classification or transaction replay is authorized by this path.
- The existing disposable hosted PostgreSQL repair integration suite now exercises the actual maintenance session, table fence and strict desktop observer: a clean review, late client with transaction-scoped cached statistics, blocked table write, rejected review, unchanged fixture data and lock release. Existing general maintenance semantics and tests are unchanged. The fixture requires PostgreSQL 15+ (stats_fetch_consistency). It is invoked by the existing Windows PostgreSQL acceptance job, not a separate full CI run.
- Local environment lacks a PostgreSQL server and pg package; this new real-database test is pending execution. Live incident closure and operational release remain disabled until native acceptance and independent approval are established.

## Sixteenth stability batch — bind idle observations to the stopped process
- The idle reviewer now requires the retained launcher instance record and the exact subsequent durable busy checkpoint (same identity, next sequence), in addition to the saved idle snapshot and drain receipt. Both file digests participate in repeated comparisons. Missing, stale or altered evidence blocks the review; no evidence is cleared, and the live recovery policy is unchanged. Previous baseline receipts without these additional bindings cannot silently be replaced or accepted by the stricter review.
- Added regressions for mismatched process/pipe, missing invalidation, wrong sequence and changed retained file digests. Native Windows execution remains required.

## Consolidated acceptance gate — December 5, 2026
The accumulated Windows stability batch is entering consolidated CI on the existing draft acceptance pull request. Keep all current test suites, dependency gates, and recovery policy locks unchanged. This run is an evidence-gathering acceptance run, not approval of production use or authorization to merge/publish. Native Windows tests, real PostgreSQL exclusion, billing/PDF regressions, signed installer packaging, and all existing required jobs must pass. Physical installed-PC acceptance remains separate. Genuine writer-loss closure, interrupted-readiness launch and interrupted operational release remain disabled pending independent review and native acceptance. Do not clear retained incident markers, deploy a feed, or release v1.0.6 based solely on a CI pass.

## Native writer-loss acceptance batch
The disposable native Windows CI probe now uses a separate private registered fixture after the previous idle/busy process-loss checks. It terminates exactly the dedicated PostgreSQL writer backend in the runner-only cluster, checks HTTP 503 and refusal of mutations, validates the retained idle observation and next durable busy checkpoint, requests the authenticated incident drain over the actual Windows named pipe, requires quarantine exit 23, then exercises the read-only protected idle reviewer with real database identity, maintenance/table exclusion, public-table/catalog/sequence/upload fingerprints and the compiled 18-query reconstruction. All incident and instance evidence must remain retained and all operational/recovery flags false. The prior busy fixture is preserved. This is a native compiled-server and database integration test using synthetic registration and a fixture process-exclusion predicate, not the installed graphical native host, a signed approval or production closure. The three compiled recovery gates remain disabled. Physical installed-PC acceptance, full operational handoff and independent approval remain required. Results pending Windows CI.

## Protected idle evidence publication before restart review
The production graphical idle-review worker retains the immutable baseline and hydration receipts inside the existing database maintenance, table and native protection scope. It rechecks the registered database and incident identity, then compares a third fingerprint after receipt publication before returning success. Final file digests are checked again after protection exits. Partial receipts remain non-authorizing evidence and cannot be overwritten to hide differences. Tests cover publication failure, lost exclusion and final fingerprint changes. This does not enable operational restart or replace signed approval and physical acceptance.

## Shared receipt publication native acceptance
The real writer-session termination fixture now invokes the same immutable idle receipt retention helper as the installed graphical worker while its database locks remain held. The native fixture checks both retained file digests after completion. This exercises real file retention and the third protected fingerprint, but does not certify the installed mutex, signature authorization, or live operational restart. No production gate changes.

The compiled server is also launched once more against the quarantined fixture without authorization. It must exit nonzero for unresolved maintenance evidence, create no new checkpoint, retain the exact incident/drain/instance and review receipts, and preserve the synthetic stock/customer records. This is an explicit negative restart test; it does not exercise approved operational activation.

## Authorized restart preflight chain integrity
The retained private attempt, exact spawned process, and stopped preflight receipt are now independently re-read and checked as one chain at receipt retention, final operational preparation, and every cold-start snapshot. This binds the original coordinator identity, incident, authorization, pending marker digest, executable, database identity, registration/configuration digests, process and no-traffic flags. A substituted attempt or spawn, malformed receipt, or changed configuration rejects continuation even if the later marker remains valid. This is a diagnostic verification helper, not a production policy override. Positive authorized native restart and physical acceptance are outstanding.

## Recovery billing-release writer identity
Protected loopback readiness now observes the dedicated writer on that very session. The native reviewer independently matches its PostgreSQL backend PID and exact start time, refreshes statistics on every observation, and checks the same identity during both ordinary recovery acknowledgement and signed interrupted operational publication. A replaced or missing lease cannot authorize business traffic. The existing receipt and marker safeguards remain; CI covers a real writer release and replacement under cached transaction statistics. Positive installed, authorized cold-start acceptance and production gate activation remain outstanding.

## Positive disposable cold-recovery acceptance
A separate native Windows test compiles the real server and acknowledgement engine with an alternate, runner-path-and-database-bound policy only in an explicitly disposable fixture; the normal policy, original executable and prior incident/drain evidence remain byte-identical. Synthetic archived authorization and preflight evidence permit exercising the real cold-start engine against the populated CI database, including all 21 transaction stages, exact PostgreSQL writer observations, refusal of login before acknowledgement, successful login and credit invoice after acknowledgement, duplicate prevention, historical stock/customer preservation and upload preservation. The alternate executable is removed and is never packaged or signed. This is positive engine acceptance, not actual independent signature or installed native mutex approval, and does not enable any production gates. Actual CI results pending.

## Positive recovery acceptance — native launcher exclusion
Extend the separate disposable positive recovery executable scenario to use the production Windows native lifecycle owner and its actual launcher mutex. Assert that the POS port is stopped before launch, a competing lifecycle host cannot enter, and the mutex remains held throughout acknowledgement and billing verification. A deliberately mismatched independently observed writer must retain the exact cold-start hold, produce no restart acknowledgement, and continue refusing login before the same process completes successful acknowledgement. The child-process identity callback and prior authorization evidence remain synthetic; this is not signed installed-host acceptance. No production changes or policy activation.
