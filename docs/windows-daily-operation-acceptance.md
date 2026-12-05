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
