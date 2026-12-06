# Full Windows maintenance toolkit migration

Status: development prerequisite only. This is not an installed migration or authorization to activate a release.

## Physical blocker
Original 1.0.6 maintenance coordinator remains bound to the original installation, registration, SID, database binding, manifest and full application tree. Its per-release review timeout was 300 seconds; the laptop's successful independent review took 306.95 seconds. The signed 1.0.8 candidate passed independent review in 116.02 seconds. Original 1.0.6 was still operational after activation failed. The 1.0.8 publication must remain immutable.

Existing recovery-bootstrap replacement handles only seven fixed files under update-tools; it does not replace the coordinator, native lifecycle worker, maintenance UI, Node dependency graph or desktop launcher. Copying files into the original project, rewriting PILOT-FILES.json, refreshing installation-identity.json, or repointing runtime-registration.json to a prepared release is not a supported migration.

## First implementation
review-windows-maintenance-toolkit-migration.ps1 is an observation-only prerequisite, to be run only from independently authenticated support tooling. It binds the registered original project and runtime, checks the exact newer candidate in managed prepared storage, uses full existing native release review for both, checks required entry inventory, and rejects known selection, maintenance and recovery conflicts before and after review under the native mutex. Registration, identity, database binding and trust fingerprints are rechecked. No candidate execution or persistent authorization is performed. The scope is intentionally limited to the first migration before a managed release is selected. This is not database backup certification or proof of a complete migration.

## Remaining implementation gates
1. Separate immutable original installation identity from executable toolkit identity throughout native host, coordinator, launcher, runtime registration validation, backup/restore and repair. Never use an unverified arbitrary root or environment override.
2. Define independently signed toolkit delivery and exact complete execution inventory, including dependencies, native supervisor and fixed entrypoints. Verify the trusted launcher can authenticate it without executing candidate code.
3. Design a durable journal with exclusive native mutex, previous toolkit retention, atomic selection, exact receipts and interrupted migration recovery; reject unrelated incidents and preserve database/runtime binding. Keep migration permission separate from update activation.
4. Make normal and recovery shortcuts resolve only the approved toolkit; keep original launcher fallback safe and handle selected-release state explicitly.
5. Add real compiled native Windows tests for successful transition, tampering, rollback and power-loss boundaries, and verify installed upgrade on test laptop before production.

No change to published 1.0.8, active installation, database, existing recovery bootstrap or production policy. CI remains pending until development batch is complete.

## Original identity separation (first integration)
The JS coordinator now resolves the immutable original root from validated registration under the native mutex rather than inferring the original from the module directory. Registration and installation identity digests are retained and rechecked before orchestration. Existing original-only execution is explicitly preserved: resolveWindowsCoordinatorRoots rejects every alternative toolkit directory. Current-release selection uses the original root, independent of the selected application. Fixture tests cover mismatched roots and modified registration/database evidence. This is the first identity-separation step, not a completed migration; native worker, compatibility and backup still intentionally execute the verified original toolkit. No new activation authority is introduced.

## Durable selection evidence (development-only)
A dedicated append-only toolkit journal binds original/candidate digests, permanent registration, installation identity, database binding, trusted key and review digest. Each stage has an exclusive, flushed record linked by SHA-256 to the previous revision. Protected scope, exact inventory and directory identity are checked throughout; stale or altered records block progress. The recovery classifier distinguishes an interrupted switch, observed candidate selection, rollback and terminal evidence without granting any authority to execute, migrate, start the POS or activate an update. Both independently verified toolkit identities and the same registration are required. Tests exercise terminal and interrupted transitions, altered evidence and lost protection. Actual native pointer publication, independently signed executable inventory and rollback execution remain unimplemented; this module is intentionally not connected to live launch paths.
