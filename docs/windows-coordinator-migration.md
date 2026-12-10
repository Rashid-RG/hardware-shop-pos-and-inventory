# Registered Windows coordinator migration — design gate

Status: design only; no migration, installation or recovery authorization is granted.

## Physical evidence, 2026-12-10

- Registered 1.0.12 installation remains operational after two 1.0.14 update attempts.
- Update stopped at preparing-compatibility-images, before orchestration. Initial missing local Node 22 Linux image was resolved.
- Disposable Docker npm ci succeeded (368 packages, exit 0). Windows PowerShell 5.1 strict stderr redirection reproduced NativeCommandError. The original Docker Node -e probe also lost literal quotation marks.
- Development commit 2dad9a4f passed the actual Windows PowerShell native command regression, both existing compatibility tests and the real Docker quoted-argument probe. This is not complete installed-update acceptance.
- The fresh v2 backup and uploads checksums matched; a separate PostgreSQL test database restored 116 public tables, including 4 products, 2 customers and 0 sales. Original database and process remained ready. This is not a full protected final compatibility rehearsal.

## Non-negotiable invariants

1. Do not alter any original installation file, PILOT-FILES.json, installation-identity.json, runtime-registration.json, database binding, trust key or existing release-selection/recovery evidence to force migration. The original full-tree verifier must keep passing.
2. The fresh setup wizard is not a migration route. Same-version repair is not an upgrade route. Existing seven-file recovery bootstrap migration does not authorize coordinator replacement.
3. Existing staged 1.0.14 does not contain the native executor fix. Do not activate it as a workaround.
4. No manually generated compatibility receipts, Docker labels, final-backup records, selection pointers or activation flags. Do not suppress errors globally or weaken the original coordinator policy.
5. Keep original installed tooling available for diagnostics and the existing recovery path. Never automatically retry a different coordinator after a maintenance hold or pending transaction is created.

## Proposed support architecture

Use a separately publisher-signed, explicitly versioned support bridge, stored outside the original application. Independently authenticate the bridge with the registered original publisher trust before any bridge execution. Bind the bridge to the specific original installation and signed candidate; reject arbitrary roots, executable overrides, linked files, changed evidence, stale offers and unknown migration protocols.

The bridge must preserve the original operational project as the identity and native lifecycle root. It must not reinterpret the bridge directory as the installed application. Scope the corrected command execution to the verified replacement worker. Reuse or independently enforce every existing activation, native mutex, database binding, release verification, backup, protected final compatibility, rollback and readiness gate. The original coordinator source remains immutable.

Implement a read-only eligibility check first. It must reject pending maintenance, writer incidents, backup locks, unsupported versions, mismatched registration, missing trust, absent/mismatched signed candidate, and unverifiable original or bridge integrity. It must not grant activation. Only an independently reviewed and tested execution protocol may later accept explicit operator approval.

Design the execution and interrupted-recovery path together: durable, exclusively created transaction evidence; fail-closed resumption under original launcher mutex; no ambiguous fallback; retained original and candidate provenance; no destructive cleanup of business data. Any update following the first successful upgrade must use the verified corrected coordinator rather than silently revert to the broken original.

## Required acceptance

- Native Windows 5.1 regression: stderr, real exit code, process launch failure, timeout, literal quotes, empty arguments, trailing backslashes and multiple executable paths.
- Real Docker preparation of both exact releases, verified dependency image and offline probe.
- Bridge authorization negative tests: wrong key, modified signed files, wrong original, changed candidate, linked files, mismatched runtime/database identity, concurrent operation, stale offer, unsupported protocol.
- Interruption tests before and after each durable transition, rollback with actual database exclusion, old launcher behavior and recovery from a failed candidate.
- Actual installed rehearsal on a disposable Windows host with the original 1.0.12 package. Confirm the original identity before and after the upgrade, business data and uploads, original and new maintenance entry behavior, reboot and a subsequent update.
- Final full CI and a new independently verified signed release. Do not claim customer-ready installation until the physical acceptance succeeds.

Until these gates are implemented and verified, leave the current registered installation operational; preserve independently verified recovery media.
