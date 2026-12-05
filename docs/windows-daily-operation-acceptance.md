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
