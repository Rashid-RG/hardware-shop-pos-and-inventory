# Shared installed update coordinator

The coordinator engine in scripts/installed-update-coordinator.mjs joins the forward installation, protected readiness, rollback and interrupted-recovery decisions. It is not yet wired to installed Windows or Mint launchers. Production activation remains disabled.

Platform adapters must supply independently verified, continuously held transition protection, durable journal compare-and-append, verified recovery backup and schema compatibility, exact release identity, stopped-process proof, atomic pointer replacement, authenticated protected startup and an operational commit that retains crash evidence until verified. A historical lock observation is insufficient. No adapter may automatically restore the business database.

A failed candidate is stopped before pointer reversal. An interrupted nonterminal transaction recovers the previous release, not the candidate. Unconfirmed shutdown, unknown pointers, protection loss and uncertain operational commit retain blocking evidence. No automatic recovery from an uncertain commit is authorized.

The unit tests use synthetic adapters and are not evidence of installed acceptance, continuous PostgreSQL exclusion, or power-loss durability. The existing platform-specific safety tests remain required.

## Durable transaction journal

The shared engine can now use the append-only journal in scripts/installed-update-journal.mjs. It binds the update ID, both release digests and recovery backup digest to sequential SHA-256-linked records. The adapter must supply an exclusive protection callback. The recovery archive must be a dedicated empty directory at initialization, never a business database or uploads directory. Partial files, inconsistent transitions and stale revisions are blocking evidence. On POSIX the file and parent directory are flushed; Windows directory durability remains an acceptance requirement. Journal records explicitly do not grant activation. The existing platform startup markers must remain in place. A new test exercises the coordinator against an actual temporary journal after reopening the interrupted transaction; actual process, backup and database adapters remain required.

## PostgreSQL transition adapter

The internal installed-update-protection module acquires gate, writer and fence in order on a dedicated session, verifies the cluster binding and durable maintenance hold, transfers writer and fence only after trusted process authentication, and reacquires both after verified child termination. The transition gate is never explicitly unlocked during work. The callback transport and process evidence must be supplied by a trusted installed adapter; this module is not a live startup authorization. A protected child cannot be returned as an operationally committed release. Current tests use a synthetic PostgreSQL client, not a real installed application. Connection loss or failed transfer leaves recovery dependent on the retained maintenance hold; advisory locking alone cannot exclude legacy or external SQL clients.

## Commit observation and uncertainty

The terminal archive is now reopened with a short-lived commit observation guard that checks the authenticated child writer and transition gate for each protected read. The guard expires when the read returns; it does not authorize journal mutation, startup, or activation. The real PostgreSQL rehearsal uses this guard instead of an unconditional observation callback during the live commit. The engine also rejects nonconsecutive durable revisions, terminal pointer mismatches, and changed terminal evidence. From the first attempt to persist the committing phase, an uncertain acknowledgement is treated as an incident, never a reason to automatically reverse the pointer. Installed Windows and Mint activation, durable maintenance-hold closure, and physical acceptance are still required.

## Continuous observation and archive identity

The normal POS writer now receives an idle-time ownership heartbeat, in addition to its transaction fences and pre-commit checks. Session end, failed ownership query, or heartbeat timeout fail closed and retain writer-loss reconciliation evidence; the watcher continues during the business pool drain until lease release. This does not make a remote connection failure atomic with a previously transmitted COMMIT and does not exclude external SQL clients. The journal additionally binds its opened archive directory identity, rejecting even a byte-for-byte replacement at the same path. A caught commit-read observation error permanently invalidates the active protection scope.

## Protected transaction composition

The shared transaction entry now composes the platform mutex, bound maintenance hold, durable journal, PostgreSQL transition protection, and lifecycle engine. Fresh preparation and interrupted recovery are distinct; unrecognized, terminal, or uncertain archives are rejected before quiescing a running application. A retained journal must keep its exact binding and revision across shutdown. Backup and release compatibility verification are required within the acquired database protection. The entry explicitly returns no activation grant because actual Windows and Mint authenticated operational closure and launcher wiring remain unavailable. No automatic restore is allowed.

## Final backup binding and cross-platform preparation

Fresh transactions now accept a release intent without a backup digest. A platform adapter must create a verified final stopped-database backup under the acquired PostgreSQL protection, then the coordinator binds its digest to the immutable journal. A preflight digest cannot be supplied as the fresh final backup. Existing/recovery transactions retain the original backup binding. The database connection contract is checked before quiescing. Linux Mint now uses the same one-click download-and-prepare route as Windows, with its native signed staging/build worker; this is preparation only, not live activation.

## Shared protected completion boundary

The composed transaction no longer delegates terminal journal persistence and commit verification to an arbitrary platform commit callback. It writes the exact terminal revision itself, independently verifies the authenticated child PID, database writer ownership, selected release and terminal journal, then stops that protected child and independently reacquires the writer and fence while the transition gate remains held. The final revision and selected release must still match after reclamation. Failure or ambiguous acknowledgement after committing is an incident, not automatic rollback permission. The retained maintenance hold still blocks ordinary startup; platform-specific operational closure and native installed restart remain necessary before enabling activation.

## Candidate process failure and gate-only recovery

A pre-commit failed protected candidate can now be stopped and reclaimed even if its writer session has already disappeared. The original coordinator gate and durable maintenance hold must still be independently observed; the authenticated stopped-process check and reacquisition of both writer and transaction fence are mandatory before any journal or pointer changes. A failed database query, lost gate, surviving fenced transaction or uncertain terminal commit does not permit automatic recovery. The composed PostgreSQL integration test closes the actual candidate database session during readiness and exercises this path. Native process adapters must provide exact child termination evidence; this is not live activation approval.

## Private installed process transport

A common Node child-process transport now implements exact executable digest and release verification, private IPC challenge/proof, independent PostgreSQL session binding, verified writer-transfer acknowledgement, bounded readiness checks and exact child termination observation. The full release digest and executable digest are kept distinct. It never accepts paths or credentials from browser requests and never terminates a process by arbitrary PID. Tests spawn real local child processes with fixture messages. The current compiled POS handoff receiver remains restricted to disposable native Windows CI; the production receiver, trusted platform installation binding and operational marker closure still must be connected before using this transport for installed activation.

## Installed-mode private receiver

The installed protected receiver is separate from the original disposable Windows CI receiver. It requires a fixed per-user managed state and runtime, registered local PostgreSQL binding, durable global update hold, exact retained platform shutdown-marker snapshots, an append-only selected-release journal and a separately persisted candidate/previous attempt. The exact executable digest, version, local database cluster and coordinator backend identity are checked. Changes to the bound records or loss of private IPC or gate fail closed. Ordinary startup guards recognize the new global hold; no business HTTP routes or scheduled jobs are enabled in protected mode. The platform still must supply verified release and backup adapters, publish the selected attempt under its native mutex, and complete operational closure; no production activation is enabled by this receiver alone.

The installed process lifecycle adapter composes the persisted attempt, private process transport and coordinator writer-transfer/reclaim methods. Before authentication the child and parent independently verify the selected journal revision under the coordinator gate. The adapter exposes exact stopped-process verification and rejects untracked children. Native mutex, selected-release and final-backup adapters plus operational closure remain required.

## Final stopped backup adapter

The installed final-backup adapter now reuses the existing platform backup workers while the coordinator retains its database gate, writer, transaction fence and existing-table SHARE locks. It verifies the bound database identity and shutdown, fingerprints public rows before and after the worker, requires the database dump and uploaded-file archive, and retains independently copied, checksum-verified components under the transaction archive. A digest of the durable final receipt binds both releases and the database cluster. Existing archives are never overwritten or rotated. The adapter requires a verified permanent runtime mapping, native mutex and installation checks. It does not prove isolated restore or cross-version compatibility; those must remain required by the release compatibility adapter.

## Managed release selection adapter

The native selection adapter uses the registered Mint project symlink and an atomic Windows JSON pointer, with an immutable archive binding for both release descriptors. A selection intent is flushed before replacement, and the current journal revision, stopped process, release integrity and coordinator protection are rechecked. Reopening the retained binding permits recognition of either exact release after an interrupted pointer acknowledgement. Installed private startup now requires this selected identity in addition to its journal and hold. The Windows ordinary launcher is not yet connected to this pointer, and terminal marker closure and actual ordinary restart remain disabled. Windows power-loss durability must be verified on the target filesystem.

## Durable operational restart closure

A cold-restart authorization is retained only after the authenticated terminal writer has stopped and the coordinator has reclaimed writer and fence. It binds the terminal journal, selected executable and database, exact maintenance records and permanent runtime. A second dedicated maintenance session under the native mutex verifies the authorization, pinned backup and release, archives all blocking records, and publishes the permanent operational release receipt before removing the global hold last. Interrupted marker closure can be retried only with matching archived evidence. Windows desktop launch now resolves the authorized selected project from the original launcher; ordinary backend startup independently checks exact release, executable and PostgreSQL identity under the startup gate. Mint's registered project pointer remains the ordinary service target. The restart closure is separate from verified post-restart operational readiness; native orchestration and end-to-end acceptance still must be completed. No automatic SQL restore is allowed.

## Installed orchestration composition

The shared orchestration entry now connects bound release identity, native host mutex, durable global hold, shutdown, final backup, release selection, authenticated protected process lifecycle, cold restart receipt, maintenance closure and verified ordinary restart. The host must supply a real OS mutex, managed shutdown/restart, independent DB observations and an isolated compatibility rehearsal bound to the exact final backup. The transaction will not initialize its switch journal if that rehearsal fails. Nonterminal recovery conservatively selects the previous release; existing cold-restart authorization resumes closure, not blind rollback. This is an internal composition entry, not a browser endpoint or a complete native host. Native Windows/Mint host implementations and physical integration testing remain necessary.

## Continuous writer protection — pool admission hardening

Explicit checked-out server pool clients now reject statements outside an admitted fenced transaction, during admission or while a transaction boundary is in progress. The trusted fence acquisition callback receives a short-lived raw query facade; it expires immediately after admission. Pending queries prevent concurrent transaction boundaries; active, uncertain or in-flight sessions are discarded on release. Existing server-side writer verification and maintenance exclusion remain mandatory. This closes an application-side unfenced-query gap; privileged direct PostgreSQL access is not controlled by application advisory locks.

The main server now independently verifies the current transaction's shared PostgreSQL fence immediately before its dedicated writer ownership check and COMMIT. Dedicated writer connection and query deadlines are bounded to five seconds. This ensures lost, malformed or unavailable fence evidence cannot silently permit a transaction boundary. The new read-only PostgreSQL integration test verifies surviving transaction exclusion after writer disconnect and drain. Advisory locks coordinate participating application clients; they cannot exclude privileged arbitrary SQL or make a separate session observation atomic with COMMIT. Physical PostgreSQL integration remains required before release.

The coordinator now observes the retained database transition gate throughout long-running stages, with one heartbeat at a time and a bounded observation deadline. Definitive gate loss, observation failure or timeout irrevocably aborts the scope and disconnects the private protected child. Stage-specific writer/fence checks and exact exit proof are still required; heartbeat cancellation alone is not a shutdown receipt. The durable maintenance hold is never removed on heartbeat failure. This heartbeat does not exclude privileged external SQL or replace real PostgreSQL acceptance.

The continuous heartbeat also checks both coordinator-owned writer/fence leases during stable backup/maintenance stages and the authenticated child writer after commit verification. A monotonically advancing transition epoch distinguishes a definitive stale lease observation from a real loss; any failed SQL observation still aborts. This retains the gate through authorized transitions and preserves pre-commit child recovery semantics. Application protection implementation is ready for targeted PostgreSQL acceptance; do not treat mocked tests as real database or installed-platform acceptance.

## Mint native host

The Mint native host now uses inherited kernel flock descriptors for both maintenance.lock and update.lock. Both Node and Python independently inspect descriptor identity and Linux fdinfo exclusive lock evidence. Native shutdown is restricted to the registered systemd service and a bound global hold; recovery requires the service already be stopped rather than killing an unknown instance. Restart uses the selected registered project, stable guard and exact systemd PID/version readiness. The native host is the OS-specific portion of the full orchestration host; signed-release verification, final-backup compatibility rehearsal, database observation and entry-point composition still need wiring. No CLI activation is enabled here.

## Windows native lifecycle host

The Windows adapter starts a fixed private PowerShell host that acquires the existing desktop launcher named mutex and retains it on the same thread throughout the transaction. Its bounded sequenced protocol exposes only mutex observation, stopped-state observation, bound graceful named-pipe shutdown and authorized ordinary launcher restart. The restart verifies the selected release, registered instance, exact process start and listener, executable digest and readiness. No forced business process termination or database restoration is performed. Full native host composition, stable installation trust, and Windows acceptance remain outstanding. The existing shutdown confirmation remains; one-click approval will be integrated separately.

## Bound native database host

Both native lifecycle hosts now expose read-only installed Docker database identity observation under their own mutex. The shared database host binds permanent configuration and registered volume/cluster identity, uses only the supported loopback endpoint, verifies independent session identity against actual PostgreSQL, and constructs the protected process environment without inherited Node or private IPC injection settings. Windows pilot identity reinspection now targets the actual selected container, and Windows native protocol requests are serialized. This is the database-host portion of the coordinator; verified release provenance and exact final-backup compatibility rehearsal still must be connected before activation is enabled.

## Installed release host

Native review now binds exact release descriptors to publisher-authenticated source, the locally prepared build fingerprint and independent executable SHA-256. Mint staging writes a flushed build receipt before publishing the staged directory; older staged builds without a receipt must be staged again. Windows reviews all signed source files in the prepared tree and rejects unexpected source files or reparse points. The original installer is accepted as the previous release only if its retained installation identity still matches, not described as publisher-signed. These checks do not constitute a publisher signature on generated build output. Exact final-backup compatibility rehearsal and orchestration entry wiring remain required; no activation is enabled by this commit.

## Mint final backup compatibility worker

The isolated Mint restore worker has a separate installed-final mode. It verifies both inherited native locks, the pinned final-backup receipt and exact candidate executable, performs the existing disconnected forward and backward rehearsal, and retains an exclusive native result outside the pinned backup directory. Legacy rehearsal paths are retained. The shared compatibility host and Windows equivalent remain necessary before activation.

Windows isolated rehearsal now supports the same installed-final receipt contract, with exact previous and candidate executable checks, immutable dependency image identities, local Docker-only execution, and an exclusive flushed native result. The existing restore and rollback compatibility checks are preserved. The native final mode is not yet an activation entry point.

The shared final compatibility host now invokes the platform-specific rehearsal under the protected coordinator scope, binds the exact stopped backup and both release identities, independently compares restored core row counts to the stopped backup fingerprints, and retains a flushed verification receipt. Windows still requires trusted pinned Linux dependency images for both versions. Full host entry-point wiring and installed acceptance remain pending. No live restore is authorized.

## Native entry composition

The internal entry composes lifecycle, registered database configuration, signed release descriptors and final compatibility host under a single native mutex. The read-only review rejects retained incidents and missing compatibility prerequisites before a new hold is created. Public activation remains disconnected. Windows automatic dependency-image provisioning, permanent runtime readiness, Mint candidate runtime links and installed acceptance remain required. Configuration identity rather than a second database connection is checked inside the table-fenced backup.

## Windows dependency-image preparation

The native entry now verifies or automatically prepares immutable Linux dependency images for the exact previous and candidate release before creating the maintenance hold. It uses the existing local Node 22 and PostgreSQL images, a disposable package-only container, no live mounts, disabled npm lifecycle scripts, exact copied package hashes and an offline dependency probe. Each image is retained with a release-bound receipt. Read-only review does not create missing images; missing local base images, unavailable npm dependencies, changed receipts, or failed probes block the update before billing stops. This is not a trusted publisher signature on a locally built image. Docker and installed Windows acceptance have not been executed. Permanent runtime mapping remains outstanding.

## Mint permanent release mapping

Staged Mint releases now link configuration, uploads and backups to the registered permanent runtime after all build subprocesses exit. The common validator refuses conflicting or missing links and release review and native service use it. The fingerprint excludes verified runtime links. Existing unmapped staged releases need re-staging. Legacy data is not migrated automatically.

## Fresh Windows permanent runtime registration

Fresh Windows setup now creates its private permanent runtime and registers the existing physical Docker database before the completed setup checkpoint. The original installer configuration is preserved. Registration requires a verified incomplete database-ready setup attempt, no existing live listener, no business uploads/backups, and no unrelated control evidence. The desktop launcher verifies the receipt and starts from the permanent runtime even before the first managed update. Incomplete copies block startup rather than overwriting credentials. Existing Windows installations with business data are deliberately not migrated by this path; they require a separately verified offline migration, and legacy maintenance/backup command compatibility must be reviewed. These changes are not Windows acceptance-tested.

## Registered runtime backup resolution

Windows local backup and encrypted Drive backup now resolve the registered permanent runtime even when started independently by Task Scheduler without ARS_RUNTIME_ROOT. They reject incomplete registration, conflicting explicit paths, unrelated recovery evidence, and unrecognized selected releases. The protected stopped backup may proceed under the installed update hold; ordinary backups are blocked during that hold. Existing legacy backups remain on their original paths until explicit migration. Scheduled tasks pointing at older immutable script versions must still be reviewed and migrated before an existing installation is switched. This batch does not move existing business data or authorize runtime migration.

## Existing Windows runtime publication

The explicit offline migration command accepts a verified prepared runtime only under matching managed shutdown evidence, registered installation and database identity, a checksummed full backup created after shutdown, and disabled legacy scheduled backup tasks. It retains the originals, writes an exclusive migration incident before moving the prepared directory to permanent storage, verifies the same inventory after publication, and records a registration recognized by startup and preflight. An interrupted publication can be retried only against identical retained evidence. The original maintenance hold is not cleared and the POS is not started. The backup checksum is not a restore drill or proof of continuous SQL exclusion. Existing older installed tool versions, schedule re-enablement, actual Windows execution and full end-to-end verification remain required; do not use on live shop data before acceptance.

## Backup schedule review and repeated update backup binding

The new Windows schedule review/resume command preserves the exact existing daily task times and exports original task XML before any enable operation. It requires registered runtime and installation identity, matching owner and existing runtime-aware task actions, no unresolved maintenance, and explicit approval. Unsupported or older actions are rejected for manual migration; no task replacement or automatic backup occurs. The installed coordinator also passes the original trusted tool project to the Windows final backup worker, rather than trying to locate the native supervisor in a subsequently selected release. This does not complete Windows installed acceptance or authorize activation. Schedule resume has not been run on a real Windows Task Scheduler.

## Native one-click installation flow

Windows Maintenance Center and Mint Update Center now expose native prepared-update installation screens. The desktop command accepts only an exact candidate version and explicit installation approval, streams named progress stages outside the browser POS, and reports success only after verified operational readiness. A compiled release policy remains disabled pending installed acceptance; neither environment variables nor browser requests can unlock it. The CLI and direct coordinator entry both enforce that policy. Actual activation, rollback and interrupted-update end-to-end testing remain outstanding. The existing graceful Windows shutdown confirmation is retained for now.

## Automatic rollback: unconfirmed startup exit

The protected process transport now distinguishes an authentication failure with unconfirmed child termination from a failed handshake whose child exit was actually observed. The lifecycle permanently latches the uncertain-exit state for that coordinator session, even if an authenticated child handle was never returned. The shared stopped predicate therefore refuses pointer reversal or another protected launch after uncertain termination. Regression tests cover uncertainty, verified handshake cleanup, and failed previous-version startup. The original gate/lease and journal tests are retained. An uncertain terminal commit or failed ordinary restart still requires recovery review, not blind rollback. No production activation is enabled.

## Automatic rollback: authenticated transport failure

Typed private IPC errors during writer transfer or initialization permit the existing exact-child recovery path only after authenticated identity, original lease release and successful original gate observation. SQL errors, false/protocol acknowledgements, lost gate and uncertain shutdown remain fail-closed. Recovery verifies child termination and reacquires both writer and fence. Resumed cold-restart closure repeats backup and release verification even when the global marker was already removed. An uncertain ordinary restart is not automatically rolled back: billing may already have been admitted. No production activation is enabled.

## Installed interrupted-update discovery

A read-only native review classifies the exact retained global hold, orchestration binding, journal chain, database binding and final backup receipt. It distinguishes interrupted preparation, protected pre-commit rollback review, terminal restart closure review and uncertain/manual incidents. Published restart evidence alone is never a readiness claim. Both native maintenance centers detect a pending installed update before legacy cancellation options and route to this diagnosis. The review never changes release selection, database, maintenance evidence or services, and never authorizes recovery. Actual protected resumption, fresh retry attempt binding and physical interruption rehearsals remain required. No production activation is enabled.

## Bound native recovery entry

The native entry accepts an exact recovery ID and a separate explicit recovery confirmation. It reconstructs the original release pair from the retained hold, orchestration and journal, independently re-verifies both release identities and registered database, and checks that the recovery evidence remains identical before invoking the protected orchestrator. No paths or release descriptors are accepted from the UI. Windows recovery uses only already retained dependency images. Prepared/empty journals, uncertain commits and published-but-unverified operational restarts remain outside this automatic recovery path. The compiled acceptance lock still blocks execution. Retry startup evidence, native process exit verification and full installed rehearsals remain outstanding.

## Retained process evidence and prepared recovery

Every installed private child is assigned a durable spawn record bound to the revision-specific startup attempt before challenge or writer transfer. On interrupted recovery, the coordinator checks the full retained process inventory and probes each exact recorded PID for absence, both before shutdown review and under database protection. The probe sends no terminating signal; live or reused PIDs, denied observation, missing spawn records and legacy or inconsistent evidence require manual review. Fully prepared journals can enter an explicitly authorized previous-version-only recovery path, with a verified old pointer, final backup and compatibility checks; the original generic prepared-recovery rejection is retained unless the separate authenticated flag is supplied. Empty journals (including a crash before backup completion) are still manual review. No acceptance lock is lifted, and native Windows/Mint execution remains unverified.

## Interrupted preparation retry

An empty journal with retained shutdown evidence, no later update evidence and no outstanding backup incident locks may be classified for protected retry. Native shutdown, original release selection and database protection must be independently verified. Incomplete final/native backup directories are preserved in unique history directories before a fresh backup. A verified final backup and compatibility rehearsal are required before previous-version-only recovery. Missing shutdown evidence, compatibility evidence or ambiguous backup incidents remain manual review. The desktop review displays the new classification; graphical recovery execution still requires integration. The acceptance lock remains disabled for live activation and recovery. Native worker exit and physical interruption testing are still required.

### Desktop recovery execution wiring

The Windows recovery dialog and Mint shared progress flow pass only the retained recovery ID and separate explicit consent. Both verify operational result mode and preserve the compiled acceptance lock. No arbitrary database restore or release path is exposed. Native installed execution remains unverified.

## Consolidated integration review: Windows heartbeat scheduling

Long read-only release provenance scans now execute in a separate fixed PowerShell worker, with actual mutex verification before and after. They no longer occupy the serialized native lifecycle RPC queue needed by the protection heartbeat. The worker exposes no selection, startup, shutdown or database mutation command; release and executable identity checks are unchanged. This avoids a known false-abort path without extending the database heartbeat timeout. Native concurrency still requires Windows acceptance testing.

## Fresh update pre-shutdown revalidation

Fresh preparation rejects retained local backup, Drive backup and Drive recovery locks without removing them. The native entry rechecks permanent storage, recovery evidence, current release and registered database after expensive image preparation. The orchestrator repeats the read-only checks immediately before publishing a new maintenance hold, preserving any abandoned archive. These observations are not a shared lock with external backup workers; final stopped backup and database protection remain mandatory. The live activation policy stays disabled pending physical Windows and Mint acceptance.

## Backup admission after update hold publication

Updated Windows local and encrypted backup workers revalidate their runtime after acquiring their existing lock. Mint ordinary backup checks the installed hold after acquiring its native flock, and the encrypted worker checks the hold after acquiring its Drive lock. The coordinator probes the persistent Mint flock without creating or removing it and repeats backup observations after publishing the hold, before shutdown. This closes the ordinary updated-worker admission window; a conflicting operation leaves the hold and archive retained for review. Older workers, direct external SQL, and native acceptance remain outside this guarantee. No activation policy is changed.
