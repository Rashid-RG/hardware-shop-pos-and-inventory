# Single administrator review on Windows TEST

One global administrator can request review by an independent RS Nextward approver. A release signature cannot approve recovery. Never transfer the recovery key to the shop. No request is sent automatically.

## Operator

Keep billing paused. Preserve the open session until a protected shutdown plan is available. The workflow below begins only after a verified incident shutdown, independent reconciliation, matched archive and incident-specific restore receipt. An isolated backup drill alone does not meet those conditions.

In the Recovery Center, open Administrator / support review and create a request. Share only the resulting request JSON with the designated reviewer. Confirm the displayed fingerprint over a separate trusted channel. Never include credentials or a database dump. If the reviewer is unavailable, leave the hold in place.

## Independent reviewer

Verify the operator, incident, original sale, stock change, payments, accounts and backup evidence independently. If anything is uncertain, stop. On a separate trusted checkout with the original recovery public key, use the independently confirmed fingerprint and a non-sensitive review reference. Use fresh output filenames.

```
node tests/independent-review-tool.mjs prepare request.json FINGERPRINT REVIEW_REFERENCE review.bin
```

Check the request ID, digest, reference and one-hour expiry in the output against the review. The authorized recovery signer must sign the exact binary payload using its existing RSA-PSS SHA-256 service with 32-byte salt. Obtain the raw detached signature. No key input is accepted by this tool.

```
node tests/independent-review-tool.mjs assemble request.json FINGERPRINT review.bin review.sig response.json
```

Return only response.json. The operator imports it in the same incident and authenticates again. The installation rechecks the current database, release, original evidence, backup and operator. A changed or expired response requires a fresh review. Never replace retained files.

## Boundary

This branch verifies review evidence only. It does not authorize activation, install over a paused incident, or reopen billing. The installed native restart and interrupted publication paths require separate acceptance. Tests use a temporary Windows PostgreSQL cluster and a disposable reviewer trust root confined to the test folder.
