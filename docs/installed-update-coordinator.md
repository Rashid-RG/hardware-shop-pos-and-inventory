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

## PostgreSQL lifecycle coverage

The isolated read-only PostgreSQL rehearsal now exercises successful candidate selection, candidate failure with previous-release rollback, and interrupted switching recovered from a reopened durable journal. Each case verifies transition-gate exclusion, writer ownership, terminal journal evidence and the selected release. The rehearsal closes the protected child before returning; it does not authorize operational activation, prove physical Windows startup or replace business backup validation.
