# Windows 1.0.8 acceptance follow-up

Not yet signed or approved for production. Published 1.0.7 remains immutable.

Physical 1.0.6 → 1.0.7 acceptance: installed app detected and verified the signed 1.0.7 download. Managed dependency preparation failed because npm 11.17.0 rejects a single file used as both global and user configuration. A separate support copy of the corrected preparation tool successfully installed 367 locked packages, compiled the signed 1.0.7 source, and reported ARS_BUILD_PREPARED. No activation was observed. A subsequent in-app retry misclassified the retained prepared directory as a runtime failure.

1.0.8 contains distinct empty configuration files and retained prepared-build review using the same signed source and fingerprint checks as the native release reviewer. No presence-only approval. A disposable Windows CI fixture exercises the real preparation script with actual npm and an ephemeral signer, observes the prepared release, and rejects tampered output. The fixture does not start the POS or connect to business data. Existing mandatory tests are retained.

Remaining: full exact-commit CI, 1.0.7 protected installed activation, 1.0.8 signing and separately approved publication, physical no-command update acceptance and all outstanding checks from windows-v1.0.7-acceptance.md. No safety policy change. Multer deprecation/security warning requires separate dependency review; no dependency version changes in this batch.

## Physical installation review timeout

On the test laptop, V1.0.8 prepared successfully using the isolated support copy. Protected activation returned the generic update failure; no pending marker or update recovery archive was observed and /api/ready still reported operational 1.0.6. Read-only coordinator review reached checking-release-pair and failed. Direct native reviews of both the initial 1.0.6 and signed 1.0.8 returned exit 0; PowerShell history recorded 306.95 and 116.02 seconds respectively. This exceeds the original 300-second per-release coordinator deadline and strongly supports a timeout as the cause, although the old generic error does not prove which worker timed out on the earlier attempt. Development-only change: allow 1200 seconds per release review with explicit timeout/output-limit/failure codes, retaining the mutex, output limits, full verification and fail-closed behavior. No alteration to published 1.0.8 or installed toolkit; actual installed acceptance and CI of this follow-up remain pending.
