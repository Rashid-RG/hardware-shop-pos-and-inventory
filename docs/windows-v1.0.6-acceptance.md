# ARS Distributors — Windows 1.0.6 release candidate acceptance

**Status: staged development candidate. Not approved for production or signing until the exact candidate commit passes CI and is reviewed.**

The existing signed 1.0.5 feed remains immutable. The version number is advanced to prevent different package bytes from reusing a published version. No dependency versions, production recovery switches, accounting switches or existing installation data are changed by this version preparation.

## Release sequence

1. Complete signed-recovery CI on parent commit `2dfc8fc5ab5e57d1069d1f90a1db04824cc3acfb`. Review both Windows jobs and the actual positive recovery log, not only the aggregate workflow status.
2. Integrate the versioned candidate only after that run succeeds. Run consolidated CI on the exact versioned commit, with all existing mandatory jobs. Do not sign an artifact from an older run or a different source commit.
3. Record the exact successful Hardware POS checks run ID, 40-character head commit, Windows installer artifact digest, native update component digest, and package version. Review the three production recovery switches separately. CI with a disposable trust root is not authorization to enable them.
4. On the owner-controlled Windows workstation, use the existing graphical signing wizard with the original CI artifact ZIP, independently reviewed exact commit, and local encrypted signing key. Do not export private signing material into GitHub, chat or logs. Signing is for acceptance only, not publication.
5. Perform the installed Windows checks below on a disposable or separately backed-up test installation. Use only synthetic business records. Verify the actual graphical workflow; never induce writer loss or simulated interruption on a shop database.
6. Resolve any failed acceptance item and repeat the affected checks plus required release CI for the final bytes. No forced startup, manual deletion of recovery evidence, silent database replacement or weakened tests.
7. Approve production release explicitly after acceptance. Publish only the exact reviewed signed 1.0.6 bytes and verify the public feed signature, version and archive hash independently. Do not overwrite 1.0.5 with different bytes. Install on the shop PC only after the final decision.

## Windows physical acceptance record

Record Windows edition, Node version, installation version, commit, CI run, artifact SHA-256, test database identity (no secrets), date, and tester. Every item is **not run** until actual evidence is recorded.

| Check | Required observed result | Status |
|---|---|---|
| Fresh installation | Graphical setup, first launch, database initialized once, no routine PowerShell | Not run |
| Restart and sleep | Startup after reboot and resume, no duplicate process, valid readiness, data unchanged | Not run |
| Maintenance Center | Open from installed shortcut and desktop menu; usable scrolling, safe diagnostics | Not run |
| Existing 1.0.5 compatibility | Verified signed update offer, correct preparation, no overwriting original runtime or toolkit evidence | Not run |
| Protected update | Backup verified, update completes or safely rolls back, data and attachments retained | Not run |
| Interrupted update | Disposable test resumes or blocks safely, without replay or forced activation | Not run |
| Offline operation | Disconnect internet; reopen, log in, bill, print and export without cloud dependency | Not run |
| Billing and stock | Box/Piece including combined quantities, discounts, credit, cheque date, insufficient-stock rejection, sequential invoice numbers | Not run |
| Invoice and PDF | 24 × 27 cm continuous paper, header/footer/signature fit, repeat pages, correct sales representative; verify other PDF exports | Not run |
| Backup and restore | Test archive verified and restored into isolated target; compare stock, customer, invoice and financial records | Not run |
| Genuine writer-loss response | Disposable incident blocks writes and retains evidence; graphical authenticated review available | Not run |
| Signed recovery authorization | Installed production trust root and independently authorized operator reviewed end-to-end; no synthetic approval accepted by production | Not run |
| Recovery policy | All locked modes remain locked unless specifically approved and tested on exact release bytes | Not run |

## Known limitations

- Native positive recovery and resumed billing have been exercised with synthetic prior evidence in CI. The new archived signature scenario uses an ephemeral test key. Full installed support authorization, genuine backup evidence, native process observation and physical PC acceptance remain separate.
- The existing direct Maintenance shortcut bypass is not an automatic migration of an internally failing old toolkit. Test existing installation compatibility; keep support-only migration restrictions.
- The signed production feed and installer are not changed by this candidate preparation.
- Linux Mint is not part of the Windows-first deployment decision; retain its existing CI checks.
