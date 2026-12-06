# ARS Distributors — Windows 1.0.7 acceptance update

Acceptance-only follow-up to the signed 1.0.6 candidate. No production release authorization. Preserve the exact 1.0.6 candidate and the published 1.0.5 feed until reviewed publication is authorized. All existing tests and recovery policy remain intact.

## Observed on the physical acceptance laptop, 2026-12-06

- Fresh 1.0.6 graphical installation completed at ARS-Retry-1f2ed68b; first launch and Super Admin dashboard observed. Synthetic data only. Old 1.0.4 application, backups and incident evidence archived separately; only the old ARS test database was removed after checksum and ownership verification.
- Native Maintenance Center menu covered the top of the web content. Follow-up uses distinct native menu and WebView layout rows; compile and verify maximize, restore, display scaling, billing and invoice preview.
- Setup could not configure the exact installed version because production publication remains 1.0.5. The existing installed provisioning command successfully verified and configured published 1.0.5 (9ddbe91476e09d4515acaa419994e2daa6f0e144), activationAllowed=false. In-app check reported no newer signed release, installed 1.0.6, on 2026-12-06 21:01:11. This is detection and downgrade avoidance evidence, not installed activation evidence.
- Old 1.0.4 incident review presented five serial prompts. Follow-up consolidates all five operator findings without creating attestations or bypassing independent review.

## Required before signed update acceptance

1. Full consolidated CI on exact 1.0.7 candidate (including native components artifact). Review both Windows Node versions and all remaining jobs. Do not change or reuse signed 1.0.6 bytes.
2. Sign the new Windows bundle using the owner's local signing key and exact successful artifact evidence. Keep the private key local. Verify the bundle includes new native host components from this commit. No public feed change without approval.
3. For the test installation, establish an approved signed delivery path, verify download and preparation in the POS, preserve final stopped backup and verify isolated restore, confirm compatible schema and native activation gates. Do not bypass protected activation.
4. Verify actual update from 1.0.6 to 1.0.7, normal restart, preserved synthetic invoices/stock/customers/uploads, native header layout, Maintenance Center, offline billing, custom invoice paper and all PDF exports. Rehearse interrupted update and rollback only on disposable data.
5. Apply the remaining gates in windows-v1.0.6-acceptance.md, including independent genuine writer-loss authorization. Release only after observed acceptance and explicit publication approval.

No physical 1.0.7 acceptance or signing is recorded yet.
