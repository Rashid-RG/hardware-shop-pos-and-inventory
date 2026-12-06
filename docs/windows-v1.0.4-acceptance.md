# ARS Distributors Windows 1.0.4 acceptance gates

This is an acceptance candidate, not authorization for operational release. The already published 1.0.3 must remain immutable.

## Legacy installation compatibility

An installed 1.0.2 checks the signed feed and downloads the archive with Node, but its local staging script requires an external openssl.exe and its preparation script can resolve multiple Node/npm executables. Publishing a newer archive cannot change the code that is already installed. Do not edit installed files, replace the trusted key, or remove installation identity records to bypass these checks.

For the existing acceptance installation, use independently authenticated support media or a verified local dependency procedure; no changes to the installed application tree or database are authorized by this document. Record the exact installed version, archive digest, supported Node executable, and preparation outcome. A successful manual support rehearsal is not proof that the installed graphical path works.

## Required gates

- Full CI on the exact versioned commit, including Windows Node 22 and 24.
- Independent release signing and verification; only Windows acceptance distribution.
- Verify old-version compatibility without overwriting installed evidence.
- Physical Windows preparation, populated database backup/restore, readiness, rollback, interrupted recovery and ordinary graphical operation.
- Recovery toolkit migration remains support-only: replacement/restoration code is not yet approved for customer use; do not enable it merely because staging or CI passed.
- Live activation policy remains false until required acceptance and release approval.

Never reuse a published version for different bytes. Never weaken any existing safety test.
