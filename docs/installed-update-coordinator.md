# Shared installed update coordinator

The coordinator engine in scripts/installed-update-coordinator.mjs joins the forward installation, protected readiness, rollback and interrupted-recovery decisions. It is not yet wired to installed Windows or Mint launchers. Production activation remains disabled.

Platform adapters must supply independently verified, continuously held transition protection, durable journal compare-and-append, verified recovery backup and schema compatibility, exact release identity, stopped-process proof, atomic pointer replacement, authenticated protected startup and an operational commit that retains crash evidence until verified. A historical lock observation is insufficient. No adapter may automatically restore the business database.

A failed candidate is stopped before pointer reversal. An interrupted nonterminal transaction recovers the previous release, not the candidate. Unconfirmed shutdown, unknown pointers, protection loss and uncertain operational commit retain blocking evidence. No automatic recovery from an uncertain commit is authorized.

The unit tests use synthetic adapters and are not evidence of installed acceptance, continuous PostgreSQL exclusion, or power-loss durability. The existing platform-specific safety tests remain required.
