# Shared installed update coordinator

The coordinator engine in scripts/installed-update-coordinator.mjs joins the forward installation, protected readiness, rollback and interrupted-recovery decisions. It is not yet wired to installed Windows or Mint launchers. Production activation remains disabled.

Platform adapters must supply independently verified, continuously held transition protection, durable journal compare-and-append, verified recovery backup and schema compatibility, exact release identity, stopped-process proof, atomic pointer replacement, authenticated protected startup and an operational commit that retains crash evidence until verified. A historical lock observation is insufficient. No adapter may automatically restore the business database.

A failed candidate is stopped before pointer reversal. An interrupted nonterminal transaction recovers the previous release, not the candidate. Unconfirmed shutdown, unknown pointers, protection loss and uncertain operational commit retain blocking evidence. No automatic recovery from an uncertain commit is authorized.

The unit tests use synthetic adapters and are not evidence of installed acceptance, continuous PostgreSQL exclusion, or power-loss durability. The existing platform-specific safety tests remain required.

## Durable transaction journal

The shared engine can now use the append-only journal in scripts/installed-update-journal.mjs. It binds the update ID, both release digests and recovery backup digest to sequential SHA-256-linked records. The adapter must supply an exclusive protection callback. The recovery archive must be a dedicated empty directory at initialization, never a business database or uploads directory. Partial files, inconsistent transitions and stale revisions are blocking evidence. On POSIX the file and parent directory are flushed; Windows directory durability remains an acceptance requirement. Journal records explicitly do not grant activation. The existing platform startup markers must remain in place. A new test exercises the coordinator against an actual temporary journal after reopening the interrupted transaction; actual process, backup and database adapters remain required.
