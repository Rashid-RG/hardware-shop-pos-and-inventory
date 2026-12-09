# ARS Distributors — Windows v1.0.12 master development and acceptance
Updated 2026-12-09. This is a requirements and evidence register, not release approval. Retain all existing safety suites and module-specific acceptance contracts. Windows first; Linux Mint physical acceptance is separate. Do not repeatedly rebuild installers or rerun full CI for ordinary development. Run focused verification on changed code, then full CI for the final immutable candidate. Never delete existing business data or recovery evidence to make a test pass.

## Current evidence and release blockers
- [x] Previous signed internal v1.0.12 installer (4d4bc90b) built and installed; initial health/readiness passed. It is not the corrected candidate.
- [x] Shared Box/Piece product creation worked in the operator's test: 10 boxes × 12 pieces, cost Rs 350/piece, price Rs 500/piece, opening inventory Rs 42,000. Field discoverability remains a UI requirement.
- [x] Saved editable invoice draft with two lines survived failed shutdown. Database remained healthy; no writer-loss incident. Protected business review reported 9 structural checks passed and no retained commit intents. This does not prove prior request settlement.
- [x] Database-only safety dump restored in a disposable PostgreSQL container: 116 public tables, identical revision and payload hash for the saved draft. This is not an uploads/cloud restore or proof of accounting reconciliation.
- [x] Source correction b8c64d90 distinguishes audited read cancellation and captures bounded request diagnostics; 44 focused tests, lint and build passed on operator workstation. Current installed source files differ.
- [x] Native invoice hydration cancellation test added (400711b9); local syntax check passed.
- [x] Focused run 48300855921: recovery-postgres and both invoice-draft-postgres jobs passed; Windows failed at obsolete callback assertion before native shutdown test. Correction b7086eaa preserves fail-closed cases and tests diagnostic evidence.
- [ ] Verify corrected maintenance regression locally and native focused acceptance; test clean and dirty X-close, actual saved draft restore, login, repeated normal reopen, sleep/wake, Windows restart. Never declare actual native acceptance from static checks alone.
- [ ] Protected recovery of previously interrupted busy sessions: independently verify outcomes, exact bindings, process exclusion, maintenance/transaction locks and complete business reconciliation. The old diagnostic does not identify its HTTP route; zero retained intents alone is insufficient. Keep genuine uncertain operations blocked; no automatic replay, marker deletion or policy bypass. Design and prove an authorized recovery path.
- [ ] Corrected candidate deployment and native GUI acceptance; preserve the current database and saved work. Existing signed package is immutable; never replace different signed bytes under an already published release identity. Determine final release identity at packaging in accordance with update policy.

## UI/UX — owner requirements and proposed implementation
The user requested compact popups instead of long forms, modern professional design, no loss of daily-work capability, and better placement/discoverability of product, customer, staff and draft actions. Proposed pattern: short add/edit forms use bounded dialogs, record details use side panels, complex workflows use guided steps, and dense daily workflows retain full workspaces. Do not turn wholesale billing into a cramped modal. These patterns are proposed design, not claims of implementation.
- [ ] Audit current components and existing dialog primitives; reuse consistent responsive layout, sticky actions, keyboard focus/escape, accessible labels, validation, pending/error feedback, dirty-close protection and duplicate-submit prevention. Test at 1366×768 and common Windows display scaling.
- [ ] Product dialog: visible SKU/product code (auto-generated option retained), category, barcode, unit selector, pieces per box and conditional Box/Piece price/stock fields; compact optional brand, specs, photo, reorder and variant fields. Keep all permissions, validation, unique codes and shared stock calculations.
- [ ] Customer dialog and record details: credit limit explanation, clear outstanding/available credit, recent payments and credit actions, visible saved record and search/filter behavior.
- [ ] Supplier and employee dialogs: preserve existing role and shop scope; customer and staff records stay separate. Confirm Sales Representative terminology and billing eligibility.
- [ ] Billing workspace: readable product and stock selector, Box/Piece quantities, two-stage review/payment, wholesale credit default, clear save/restore/discard affordances and status. Preserve accounting, checkout idempotency, stock validation and receiving-account authorization.
- [ ] Invoice details side panel, quotation workspace, payment/cheque/expense/stock adjustment/cash handover/partner capital dialogs, purchasing/import guided flow, accessible report filters and dashboard.
- [ ] Profile/email verification: compact sections and OTP dialog, no forced cloud enrollment for offline billing, clear progress, resend/expiry, error and verified state.
- [ ] Maintenance Center: plain-language status, appropriately placed direct entry, one recommended action where safe, technical diagnostics separate. Compact guided changes already exist in source; installed visual acceptance is pending.
- [ ] Verify all changed forms preserve edit values, scope, cancellation, success visibility and unchanged business API behavior.

### Product editor modernization checkpoint

The existing shared EditorDialogFrame and three product tabs were confirmed in source; they have not been rebuilt. Added a reusable three-choice unsaved editor dialog and product draft comparison covering all entered fields, photo, variants, shared-stock configuration and generated initial codes. Cancel, X, Escape and duplicate-product navigation now use the close decision. Save and close uses the original validated form submission; Don't save follows the requested exit, and Keep editing retains the draft. The save decision closes on success rather than automatically opening the duplicate product. Added a synchronous in-flight save guard, visible unsaved state, prominent Save/Cancel actions and a block on selling-unit configuration while unsaved edits exist. Existing product data and API payload construction remain unchanged.

- [x] Product editor close protection implemented in source; three source regression tests added.
- [ ] Run source regressions, TypeScript/build and actual browser/Windows acceptance. Verify untouched add/edit closes directly; dirty close offers three choices; failed validation/save preserves every tab; duplicate switch retains or discards explicitly; repeated clicks do not submit twice; photo and variant changes count as dirty; Box/Piece cost, opening quantities and tier prices remain unchanged.
- [ ] Product editor focus order, native window close, global navigation, unsaved work across all modules and full accessibility remain separate requirements. The new local dialog is not an application-wide close/restore coordinator.
- [ ] Continue customer and supplier editors after checking current components rather than duplicating existing dialog work.

No test run or installer build occurred in this batch. Direct GitHub checkout still fails DNS; source commits were confirmed through the connected repository.

### Customer editor modernization checkpoint

Registration already had the shared compact frame; contact editing now also uses it. Both forms retain their existing payloads and server authorization. Added separate dirty-state checks, explicit Save and close / Don't save / Keep editing decisions for X, Cancel and Escape, visible unsaved-state status, a synchronous shared save lock and disabled inputs while saving. Registration uses a compact responsive two-column layout with associated field labels. Opening loyalty points are clearly distinguished from credit limits and debt. The customer file, scoped credit management, payment submission and ledger remain separate and unchanged.

- [x] Customer registration and contact editor source improvements; three source regression tests added in `tests/ars-customer-unsaved-editor.test.mjs`.
- [ ] Execute focused regression tests and TypeScript/build; installed browser acceptance remains required. Verify untouched and reverted forms close directly, dirty forms offer three choices, discard clears the registration draft, invalid email or required name stays open, save failure retains data, repeated save clicks do not duplicate requests, and manager-only contact edits preserve balances and historical transactions.
- [ ] Customer payment editor and credit-limit workflow are separate work; this batch did not change financial settlement or implement application-wide navigation/native shutdown protection.
- [ ] Continue supplier editor review and apply the shared pattern where appropriate.

No tests or installer builds were executed for the customer batch. Source changes were confirmed through the connected repository; full local checkout has been unavailable.

### Supplier editor modernization checkpoint

- [x] Reused the existing supplier registration popup, added explicit three-choice unsaved-work close protection, synchronous save lock, disabled inputs while saving, associated field labels and responsive contact layout.
- [x] Added a read-only supplier profile with contact details, shop-matched order/payment summaries and five recent orders and payments, clearly labeled as previews. The estimated order gap is not an authoritative payable balance.
- [ ] Supplier contact editing is not supported by the existing API. Implement a separately authorized, shop-scoped contact-only update with targeted database writes and preserved historical supplier snapshots before exposing an Edit action.
- [ ] Run the three new source regression tests in `tests/ars-supplier-unsaved-editor.test.mjs`, existing purchase safety tests, TypeScript/build and installed visual acceptance. Verify close/save/discard, validation failure, duplicate submission, scoped profile and no change to existing purchasing, return, receipt or payment semantics.
- [ ] Continue staff and sales representative editor improvements. Native shutdown and global navigation protection remain separate.

No tests or installer builds were executed in this batch. Supplier registration payload and financial handlers were preserved. No live records were changed.

### Staff and Sales Representative modernization checkpoint

- [x] Existing staff registration popup now uses shared unsaved-work decisions for X, Cancel and Escape, native validation, a synchronous in-flight save lock, disabled inputs during saves, associated labels and responsive layout.
- [x] Staff profile now uses the shared frame. Directory, profile, role search and export present the internal Cashier role as Sales Representative. Internal role identifiers, staff registration payload, permissions, salary default of Rs. 3,000 and initial attendance default remain unchanged. New registration sessions reset the role to Sales Representative. Staff records do not themselves provision login access.
- [x] Existing manager-only registration and salary display restrictions retained; hidden salary is not rendered in the profile. This is presentation protection, not proof that all server responses redact salary.
- [ ] Execute three new source regression tests in `tests/ars-staff-unsaved-editor.test.mjs`, previous workspace tests, TypeScript/build and installed visual acceptance. Check all roles, salary visibility, role search, save failure, dirty close, discard and duplicate clicks.
- [ ] Existing staff update route is present, but no staff edit control is connected to this directory. Before enabling edits, review targeted field updates, concurrent payroll/representative assignment changes and scope. Salary defaults and statutory compliance have not been reviewed in this UI batch.
- [ ] Next UI batch: customer payment editor. Preserve pending collection request identity, destination accounts, receipt choices and reconciliation. Financial actions must not acquire automatic discard/retry behavior.

No test execution, deployment, installer build or changes to operational data in this batch.

### Customer payment editor modernization checkpoint

- [x] Shared compact payment popup with independently scrollable inputs, fixed Cancel / Save Payment / Save & Print Receipt actions, labeled controls and a clear outstanding/maximum amount summary. Existing account and invoice remaining estimates retained.
- [x] All four entry paths use a common initialized draft and cannot replace an open or preserved payment. X, Cancel and Escape ask before discarding changed, unrecorded details. A close prompt cannot submit money or delete a preserved request; explicit financial submission remains mandatory. Automatically assigned representative destination is not itself a dirty change.
- [x] Source comparison against a71850ae confirmed balance validation, receipt generation and preserved request submission unchanged apart from the additional confirmation guard in the submit handler. Three source regression tests added in `tests/ars-customer-payment-editor.test.mjs`.
- [ ] Execute regression tests, TypeScript/build and installed payment acceptance, including representative cash, manager account selection, invoice/account allocation, amount/date rejection, draft discard and cancel, repeated save, uncertain response retry, and both receipt actions. Existing request persistence is preserved, not newly certified for every shop/session transition.
- [ ] Next UI batch: cheque registration. Review both customer and supplier cheque editors without changing bank clearance, posting or reconciliation rules.

No test suite or installer build executed. No payment, balance or operational data was changed.

### Customer and supplier cheque editor modernization checkpoint

- [x] Both existing cheque editor frames now use viewport portals, responsive field groups, explicit cheque-date labels, visible unrecorded-draft state and fixed actions. Registration/issuance is distinguished from confirmed clearance.
- [x] Close, X and Escape request discard confirmation for changed unrecorded details. Closing cannot submit a financial event or delete a preserved request. An open or pending editor cannot be replaced by another cheque action.
- [x] Pending request controls are no longer covered by the editor. The customer error remains visible while a request is pending. Existing supplier committed-event reconciliation and exact-request retry are preserved. Customer handling of definitive HTTP rejection remains unchanged; this batch does not establish that every rejection proves non-commit.
- [x] Source comparison against 83d3af9e confirmed both validation blocks, network transport and supplier reconciliation, and submission blocks unchanged except the added discard-confirmation guard. Five source regression tests added in `tests/ars-cheque-unsaved-editor.test.mjs`.
- [ ] Execute focused tests, TypeScript/build and installed browser acceptance. Verify received/issued and cheque dates, future maturity, active bank selection, historical invoices/bills, clearance, rejection, bounced/dishonoured/returned/cancelled actions, failed response with retained request, retry/reconciliation, and scope transitions. Review customer pending-request storage/rejection semantics separately during financial safety review.
- [ ] Next UI batch: stock adjustment. Preserve signed quantity/unit conversion, reason, permissions, request identity and stock audit trail.

No test suite, installer build, production cheque operation or changes to business data in this batch.

### Stock adjustment editor modernization checkpoint

- [x] Existing stock adjustment popup now shows current recorded and proposed base stock, responsive fields, explicit signed unit conversion, audit reason and fixed actions. Return is labeled as stock-only rather than an invoice refund.
- [x] Close, Cancel and Escape ask before discarding unsubmitted changes. Changing the product cannot silently replace a dirty draft; changing the adjustment type no longer resets the entered quantity. A synchronous save lock prevents repeated submissions during an active save.
- [x] Pin original product quantity, active shop and observed packaging/variant signature when selecting the product. Block submission if these observed values change, and pass the original stock quantity into the existing server-side audited update's optimistic concurrency check. Variant-managed stock is redirected to the individual variant editor, consistent with the server's existing rejection.
- [x] An unconfirmed response disables further submission within the current editor and offers a movement-history review action. No automatic retry or adjustment reversal. The existing signed quantity, nonnegative stock, safe-integer and mandatory reason validation remains intact.
- [ ] Execute three new source tests in `tests/ars-stock-adjustment-editor.test.mjs`, existing inventory and PostgreSQL integration tests, TypeScript/build and actual Windows acceptance. Verify Box/Piece conversions, stale stock, variant rejection, insufficient quantity, role/shop restrictions, duplicate clicks, confirmed audit movement and uncertain response recovery.
- [ ] A component-local review state is not durable idempotency. The generic product update still lacks an adjustment-specific durable request key; server-side packaging identity checks and cross-session uncertain-outcome handling require separate financial/inventory safety review. The operator must review refreshed stock and history before another adjustment after an unconfirmed response. No claim of exactly-once processing.
- [ ] Next UI batch: expenses. Preserve financial account selection, explicit posting, durable request identity and reconciliation.

Nine direct source assertions against the committed inventory file passed; this is not execution of the committed Node regression suite. No installer build, full CI, actual stock write or operational data change was performed.

### Expense editor modernization checkpoint

- [x] Shared compact expense popup now uses a viewport portal, responsive field layout, clear labels, fixed actions, recorded account balance and estimated balance after payment.
- [x] X, Cancel and Escape ask before discarding changed unrecorded details. Closing does not post money or remove a preserved request. New drafts reset all form fields, including category and payment method, while scope/session changes clear unsubmitted form state.
- [x] Amount and description checks mirror the existing server limits (positive amount up to Rs. 1 billion, two decimal places, description up to 1,000 characters); matching active cash/bank accounts and sufficient recorded funds remain mandatory. Existing request persistence, UUID and financial transport preserved.
- [x] Pending expense controls remain visible outside the modal; another expense cannot be opened while a saved request awaits confirmation. Six direct source comparison/check assertions passed. Three source regression tests added in `tests/ars-expense-editor.test.mjs`.
- [ ] Execute focused tests, TypeScript/build and installed Windows acceptance. Verify cash and bank expenses, amount/category checks, insufficient funds, dirty close, duplicate clicks, ambiguous response and exact retry, storage failures and receipt/voucher records. The existing async request lifecycle across concurrent shop/session changes has not been independently verified; do not claim full cross-session idempotency from this UI improvement.
- [ ] Next UI batch: cash handover. Preserve assigned representative account, authorized receiving account, decision evidence, durable request and independent acceptance.

No Node test suite, installer build, CI run or actual financial transaction executed in this batch.

### Cash handover editor modernization checkpoint

- [x] Representative request and manager decision editors use the shared compact popup with viewport portals, fixed actions, draft discard confirmation on close/Cancel/Escape and separate recorded cash, pending reservations and available cash summaries.
- [x] Representative request requires readable saved-request storage, an active listed office account, positive two-decimal amount within available cash and no existing pending request. A storage-read error is shown separately from data loading errors. Exact saved request ID and body remain preserved; no automatic financial submission from a close prompt.
- [x] Manager decision review shows source, receiving account, amount, request note and status. Rejection requires a reason. An uncertain decision disables editing and submission in that popup and directs the operator to refresh the register before another decision. No automatic opposite decision, replacement request or retry.
- [x] Eight direct source checks passed, including exact representative request transport/payload and voucher retrieval preservation, unchanged manager decision payload and retained amount/account guards. Three source tests added in `tests/ars-cash-handover-editor.test.mjs`.
- [ ] Execute regression tests, TypeScript/build, actual installed representative and manager acceptance: request, insufficient cash, storage failure, exact retry, physical receipt, rejection, concurrent decisions, ambiguous response, refreshed status and confirmed voucher print/download.
- [ ] The existing server remains authoritative for transfers and scope. Manager decision review state is component-local; durable uncertain-decision recovery and same-owner session transition safety are not independently verified. No claim that every financial edge case is resolved.
- [ ] Next UI batch: partner capital. Preserve owner authorization, ownership shares, account postings, approval and financial history.

No Node test suite, CI run, installer build or real handover transaction executed in this batch.

### Partner registration and capital editor modernization checkpoint

- [x] Partner registration is now a separate compact popup with optional agreed ownership, assigned/unassigned and proposed ownership totals, native constraints, explicit discard confirmation and synchronous registration lock. Unconfirmed registration disables repeated submission within the current popup and offers a directory refresh/review. Registration remains separate from capital posting and login access.
- [x] Existing capital posting popup now uses a viewport portal, active partner selection, clear contribution/drawing explanation, recorded balance, funds after cheque commitments, estimated balance after posting and fixed actions. X, Close and Escape confirm discard of unrecorded changes. Posting still requires the existing explicit confirmation and durable request identity.
- [x] Pending capital requests no longer sit behind the modal; existing committed-status verification and exact retry remain available. Successful submission or verification resets the capital draft. Existing ownership agreement, allocation, journal and movement logic retained.
- [x] Eight direct source comparisons/checks passed against the previous commit. Updated the existing dedicated partner workspace popup regression to check the new guarded open/close and unobstructed retry behavior, retaining the disabled-state and exact-request checks; added two further draft and posting safety tests.
- [ ] Execute partner workspace/dynamic partner and financial integration regressions, TypeScript/build and installed acceptance. Verify optional ownership, 100% aggregate cap, contribution/drawing, uncommitted funds, failed responses, same-request verification/retry, immutable journal history and permission scope.
- [ ] Registration uncertainty is component-local, not durable registration idempotency. Directory review is required before retrying; a refresh is not proof of non-commit. Existing ownership-change and status-change native prompts, agreement/allocation form navigation, and documentary review editor remain separate work. No change to server authorization, partner statement calculations or ownership history.
- [ ] Next UI batch: invoice detail side panel review. Check already implemented side panels and saved historical values, then address remaining presentation or navigation gaps without changing saved invoices, totals or print behavior.

No Node test suite, installer build, CI run or live financial operation executed in this batch.

### Invoice detail modernization checkpoint

- [x] Existing report invoice side panel retains original saved item prices, discounts, invoice totals and shop scope. Added verified historical unit conversion details, refunded invoice context, gross invoice-linked collection history across all loaded dates, fixed footer and Escape close.
- [x] Customer invoice detail now shows saved U/M and recorded conversion factors, original-value explanation and refund date/reason. Existing customer collection balance, uncertain-balance warning and refund workflow remain unchanged.
- [x] Seven direct source comparisons passed; three regression tests added in `tests/ars-invoice-details-history.test.mjs`. Gross collections are explicitly not a current receivable or refund-adjusted net amount; unallocated payments are excluded.
- [ ] Execute source regression tests, TypeScript/build and installed acceptance. Verify historical Box/Piece snapshots after catalogue changes, missing historical unit, cross-shop isolation, later linked collections outside report dates, partial and full returns, original total preservation and panel navigation.
- [ ] Reports remain read-only. The existing audited POS reprint/PDF workflow was not modified; actual reprint, PDF layout and physical paper acceptance remain outstanding. No direct invoice PDF action added to the reports side panel.
- [ ] Next: consolidate interface verification and remaining supplier/staff edit requirements before further financial changes. Avoid presenting source-only changes as completed installed acceptance.

No Node suite, CI run, installer build or operational data mutation in this batch.

### Secure supplier editing checkpoint

- [x] Added manager-only supplier profile PUT route with explicit shop admission, database write-health guard, strict six-field payload, and original contact snapshot. The targeted transaction locks the supplier row in the existing fenced pool, rejects conflicting edits, avoids a second audit for an already matching value, and commits the contact update and activity audit together. No purchase, payment, inventory or financial record updates are performed.
- [x] Added a dedicated supplier contact editor reachable from the profile for Super Admin and Store Manager. Existing registration permissions remain unchanged. Editor includes native validation, stale-prop detection, save lock, save/discard/keep-editing confirmation and Escape close. The authenticated App handler refreshes the directory after a confirmed save.
- [x] Five focused Node tests passed using a simulated PostgreSQL client; both tested file blob hashes match the committed files. Seven direct source integration assertions passed. Updated prior read-only profile regression selector to account for separate edit popup.
- [ ] Actual PostgreSQL integration, route authorization, concurrent changes, audit reporting, TypeScript/build and installed acceptance remain required. Value comparison is not a monotonic revision or durable request-ID ledger; an intervening edit that restores the same old values is not detected. Historical stored snapshots are not rewritten, but individual views that resolve live supplier names may display updated names.
- [ ] Next: secure staff contact editing. Review existing employee route and payroll/representative links; do not permit role, salary, attendance or login changes through a contact-only edit.

No production record changes, full CI or installer build were performed.

### Secure staff contact editing checkpoint

- [x] Added manager-only staff profile PUT route with explicit shop admission, writer health protection, strict name/phone/email payload and original contact snapshot. The fenced transaction locks the scoped employee row, rejects stale contact edits, avoids duplicate audit entries when the desired values already match, and atomically records the contact change and audit.
- [x] Staff profile now offers a separate contact-only editor for Super Admin and Store Manager, with native validation, unsaved-work decisions, Escape close, stale-prop detection and synchronous save lock. The authenticated App handler refreshes staff records after success. No payroll, role, attendance, performance, login, or representative-account columns are written by this route.
- [x] Five focused Node tests passed on Node 22.16.0 using a simulated PostgreSQL client. Both local file Git blob hashes match the committed files (`90e55b33bfc700008d269d4eb7306c165a88d95b`, `a74611c3fc12fa91c1ff35aaec9980637946943d`). Seven source integration checks also passed.
- [ ] Real PostgreSQL/HTTP authorization and concurrent-update integration, TypeScript/build and installed UI acceptance remain pending. The older general employee PUT route still permits operational field changes and was not changed; audit its callers and concurrency/authorization before exposing a general editor. Staff name changes may appear in reports that resolve current names rather than stored snapshots. Value comparison is not a durable revision/request ledger.
- [ ] Next: consolidate UI regression verification and fix incompatible assertions or compile errors discovered, then address application-wide navigation and native close acceptance. Do not release solely on source checks.

No full CI, installer build or operational record changes in this batch.

### Consolidated interface verification checkpoint

- [x] Reviewed 19 source-based regression files against the committed branch (initial application source at 46dd6756). Ran their synchronous test bodies in a JavaScript assertion adapter against exact GitHub source contents, not a native Node test-suite run. Initial 17-file pass: 76/81 cases passed; five failures were obsolete low-scroll labels/frame expectations and stock-history button wording. Inspected actual controls before changing tests.
- [x] Updated `ars-low-scroll-workspaces.test.mjs` and `ars-wholesale-workspace-staff.test.mjs` to assert current credit values and disclosure, shared dialog viewport bounds, separately scrollable body and fixed submit actions, final-step shipment confirmation, and actual movement-history open/close behavior. No financial safety assertions removed. Rechecked all 11 cases in the changed files successfully; remaining original passing cases were unaffected because application source was not changed. Two additional billing/notification suites passed 8/8. Combined final source-case evidence: 89/89 across 19 files.
- [x] Independently executed both supplier/staff contact suites with Node 22.16.0 against local copies whose four Git blob hashes match the committed source/test files. Result: 10/10 tests passed with simulated PostgreSQL clients; not a live database test.
- [x] Added `npm run test:interface` to run all 21 selected files under the native Node runner in one command. Full `npm test` remains unchanged; no workflow or release safety gates changed.
- [ ] Full local checkout unavailable in this environment (GitHub hostname resolution failed). The combined npm command, TypeScript check, build, live PostgreSQL/HTTP tests, real visual/accessibility and installed Windows tests are still required. The source assertion adapter cannot establish runtime behavior or compilation. Billing draft/workspace behavioral suites and other safety suites are not replaced by this focused selection.
- [ ] Next: implement application-wide unsaved-work protection for navigation and native window close, keeping financial pending requests separate from editable drafts. Review the existing desktop shutdown protocol and invoice draft durability before extending it.

No full CI, installer build, operational data writes or production deployment performed in this batch.

### Windows workstation verification and TypeScript correction

- [x] User's Windows development checkout fast-forwarded to bf2ab140, preserving untracked cloud/account-broker/wrangler.migrations.toml. Native `npm run test:interface` passed 99/99, zero failures/skips. `npm run build` completed successfully with three CommonJS import.meta warnings in signed-update, backup-verification and installed-readiness script entry-point guards. Those warnings remain to be reviewed during installed/release validation; do not change bundle format merely to suppress them.
- [x] User's `npm run lint` found eight errors: five from inferred discovery callback/result types and three from JSX key attributes on named components. Added explicit JSDoc discovery types without changing runtime checks, and placed the same keys on React fragments to preserve remount identities without passing key as a component prop.
- [x] Isolated TypeScript 5.8.3 consumer check passed using the exact committed discovery source (Git blob b33d8d830af6e5407f5bc73b57baa4770ddc4545) and a declaration-only stand-in for the imported recovery helpers. This confirms callback and candidate typing, not full application compilation.
- [ ] Fast-forward Windows checkout and rerun `npm run lint`, `npm run test:interface`, `node --test tests/account-recovery-discovery.test.mjs`, and `npm run build`. Full repository checkout here remains blocked by DNS; full lint and integration after these corrections are not yet verified. No runtime guards, authorization, financial behavior or compiler settings were relaxed.
- [ ] Resume application-wide unsaved-work work after the corrected compilation passes.

No new installer, CI run or production changes.

### Application-wide navigation protection — first implementation

- [x] Windows workstation verified commit 2c0795cb: lint passed, interface tests 99/99, account-recovery discovery tests 4/4, production build passed with three existing CommonJS warnings.
- [x] Shared desktop close bridge now inspects open modal editors outside Billing and provides a separate active-workspace navigation inspection, resolution and verified-clean admission. The existing native API remains inspect/begin/poll. Existing offscreen draft detection remains authoritative for ordinary native close; navigation does not inspect or remove offscreen work.
- [x] Intentional module changes, sidebar logout and shop switching use guarded navigation. A dirty active invoice prompts Save draft and continue / Don't save / Keep editing. Saving uses the existing editable invoice draft API, never checkout. Pending checkout, busy operations and open dialogs prevent navigation; users resolve other editors through their own actions. Session-expiry and permission-enforcement paths remain separate and unblocked for security.
- [x] Shared operation lock prevents concurrent native/navigation resolution. Navigation rechecks session/shop/module identity and current clean state after asynchronous completion. Retires only the active invoice's temporary session copy when the current draft exactly matches a confirmed database copy; original saved database draft remains intact. No clearing other shops/users or pending requests.
- [x] Four exact committed file blob hashes verified; 14/14 Node tests passed (six new navigation bridge tests and eight existing desktop work-state tests). Ten direct source integration checks passed. Dashboard navigation regression updated to require guarded role-permitted navigation.
- [ ] Full TypeScript/build and browser/installed Windows acceptance remain required for this new batch. Run `node --test tests/ars-navigation-draft-bridge.test.mjs tests/desktop-work-state.test.mjs tests/windows-desktop-close-lifecycle.test.mjs tests/ars-dashboard-navigation-ui.test.mjs` in the consolidated verification pass.
- [ ] This is not complete system-wide draft protection. Nonmodal editors and internal workspace navigation still require explicit dirty-state registration; other modals are blocked rather than automatically saved. Existing forced sign-out, browser reload, operating-system shutdown/power loss and metadata-only billing drafts require separate review. Pending financial request recovery outside Billing remains governed by existing module-specific storage and controls. Native window close was not executed in this batch.
- [ ] Next: register actual non-invoice dirty and busy editors with a shared guard, review internal navigation and native close acceptance, and preserve existing financial request semantics. No automatic posting or universal discard action.

No full CI, installer build or operational data mutation in this batch.

### Application-wide navigation protection — second implementation

- [x] Shared bridge supports independent workspace blockers that refuse navigation and native close without invoking any invoice or financial resolution. Hook registers and releases each inspector with its owning React component.
- [x] Quotation composer detects edited customer, lines, discount, notes, validity and pending selling-unit selections. Close/cancel/Escape require explicit discard confirmation for edited work. Save remains the existing explicit quotation creation operation, with a synchronous lock and disabled composer fields. Conversion remains an explicitly confirmed separate operation.
- [x] Purchase-order wizard detects edited supplier, lines, pending item, variant, unit, quantity and cost. Close/cancel/Escape confirm discard, never create an order. Creation still requires the final review step and original supplier/line checks; added role and active-editor guards. Composer fields disabled during submission and close confirmation.
- [x] Company settings track all editable fields and branch profiles against a loaded baseline. Guard intentional module/branch switches, explicit discard, concurrent save/logo upload and stale settings props while mounted. Changed settings source requires review before saving; confirmation cannot silently accept a subsequently changed source. Existing server authorization and save payload remain intact.
- [x] Native Node 22.16.0 ran 17/17 shared navigation and workspace-state cases, including three new independent-blocker tests. Five local Git blob hashes matched exact committed files. 28 existing source regression cases and three new editor-protection source cases passed in the JavaScript assertion adapter (31/31 source cases; not native UI acceptance).
- [ ] IMPORTANT discovered blocker: App.handleRefreshDb sets isLoading=true and the JSX replaces the active workspace with a loading screen. This can unmount the editor and unregister its guard during a same-scope refresh. Do not claim refresh resilience or full unsaved-work protection until this is corrected. Next implement scope-bound refresh hydration that preserves mounted workspace only when the authenticated user and shop remain the same, rejects stale responses and keeps security-sensitive scope changes gated. Verify concurrent refresh, save success, network loss and scope invalidation.
- [ ] Full TypeScript/build, real browser interactions and native installed Windows acceptance for these changes pending. Non-invoice editors use explicit save/discard within their own workspace rather than a generic navigation save action. Internal non-modal financial panels, forced shutdown and durable draft handling remain to be reviewed. No universal financial auto-save or discard was added.

Run `node --test tests/ars-workspace-blockers.test.mjs tests/ars-workspace-editor-protection.test.mjs tests/ars-navigation-draft-bridge.test.mjs tests/desktop-work-state.test.mjs` during consolidated verification.


### Scope-bound refresh and mounted workspace checkpoint

- [x] Replaced unconditional workspace loading/unmounting with verified authenticated session, role, shop and allowed-shop scope admission. Same-scope refresh leaves the mounted editor in place, displays unobtrusive progress and provides an explicit read-only retry after transient failure.
- [x] Monotonic request sequence and live scope checks before and after JSON parsing reject stale responses. Logout and shop changes invalidate prior hydration; prior-session 401 cannot sign out a replacement session. Server `_meta.activeShopId` must match an authorized shop profile; an authorized fallback starts a separate scope hydration without applying its data under the previous scope. Unauthorized/missing scope or 403 gates the workspace. Late settings writes are scope-checked before updating client state.
- [x] Eight focused cases in `tests/ars-scoped-refresh.test.mjs` passed using a JavaScript assertion adapter against the exact committed App refresh function with mocked fetch/state setters. This is behavioral simulation, not React mounting, native Node runner or live PostgreSQL/Windows acceptance. Application commits ab38bcff and 604b4b86; tests c60ff213.
- [ ] Run native focused tests, lint/build, actual Windows browser and native close tests. Check overlapping saves/refresh, failed refresh, login/logout, shop switches, 401/403, and dirty quotation/purchase/settings/invoice forms. Verify editor components do not themselves reset local fields on refreshed props. Other direct-fetch modules, forced session expiry, full shutdown/power-loss persistence and business request reconciliation remain separate.
- [ ] Next: audit component-level refresh effects and pending nonmodal financial actions; then consolidate native acceptance without weakening safety checks.

No full CI, installer build, production deployment or business data mutation performed.


### Financial workspace navigation and procurement recovery checkpoint

- [x] Audited refresh-dependent effects in quotation, purchasing, product, customer, inventory, POS and company settings. Company settings already preserve dirty values on same-scope source changes. This review is not a complete verification of every nested editor.
- [x] Customer collection, customer/supplier cheque and expense in-flight locks now register with the shared workspace guard. Internal accounting tabs and finance sub-workspaces consult the same guard before leaving. Procurement guard covers in-flight return/refund/payment, open unsubmitted return and edited unsubmitted refund; internal procurement tabs respect the guard. It is deliberately not a permanent lock on already preserved request records after their submission has settled unsuccessfully.
- [x] Confirmed purchase return no longer forces a full browser reload; uses App's scoped refresh after the existing exact response-ID check and preserved request cleanup. A refresh failure does not trigger an automatic repost. App's existing refresh error banner is the primary failure signal.
- [x] Supplier payment close/Cancel/Escape confirm unrecorded draft discard, preserve existing payload and original request retry. Unconfirmed payment controls are visible rather than obscured by the editor. Prevent replacing an active procurement draft; confirm before discarding return/refund fields or clearing entered return lines when changing the return date. Existing financial validation, APIs, storage keys, request IDs and posting rules unchanged.
- [x] Six focused regression cases in `tests/ars-financial-workspace-guards.test.mjs` passed using the JavaScript assertion adapter against committed source and the actual shared bridge implementation (source checks and mocked behavior, not native React/Windows or live database tests). Test commit feceaf9f.
- [ ] Run the new native focused test, earlier interface/close/financial regressions, lint and build. Verify live browser/nav/close behavior during a slow financial request, network failure and exact-request retry. Verify purchase return record refresh and supplier refund/return discard and date change. Verify previously confirmed records remain intact and no posting occurs from close or navigation.
- [ ] Idle preserved requests can be revisited in their original workspace; this batch does not introduce a global durable financial-request recovery registry or certify cross-session idempotency. Other financial submodules (cash handover, partner capital, refunds, receiving and reconciliation) and POS metadata-only draft protection remain separate audits. Forced security scope changes can still unmount the workspace. No production approval.

No full CI, installer rebuild, deployment or business-data mutation.


### Warehouse, handover, refund and partner draft checkpoint

- [x] Cash handover request and decision, mixed invoice refund review, landed-cost approval, receiving and shipment registration register live operation/editor blockers with the existing shared navigation/native-close bridge. Closing edited refund reasons, shipment registration, receiving quantities/notes, or landed-cost evidence requires explicit discard where applicable. No close action posts stock or money.
- [x] Receipt balance refresh retains quantities and rejects older replies. New receipt admission requires a successfully loaded balance snapshot, all entered lines still present, and unchanged existing whole-number/remaining quantity validation. Entered quantities clear only after a confirmed receipt, or explicit user clear/discard. Existing preserved exact-request retry and request key remain intact.
- [x] Partner agreements and profit allocation track edited input, offer explicit discard and block internal/external navigation while dirty; synchronous lock guards the two approval submission handlers. Capital and documentary review locks register in the shared bridge; closing edited review evidence confirms discard. No changes to permanent posting endpoint payloads, permissions or allocation math.
- [x] Six cases in `tests/ars-warehouse-partner-workspace-guards.test.mjs` passed via JavaScript assertion adapter against committed source, including simulated delayed receipt response and balance verification. Commit 7a2b5476. These are not native Node, React or installed Windows tests.
- [ ] Run new native focused tests, all prior focused regressions, lint/build, browser and actual Windows tests. Verify pending requests remain recoverable, data scope changes, receiving quantities and current stock, no duplicates, close/discard/reopen, and original accounting results.
- [ ] Remaining risks: mixed refund uncertain outcome is still component-local and can be lost if eligibility changes/unmounts; durable reconciliation is separate. Receipt pending storage is shop/order scoped, not owner-bound; server authorization remains required. Per-partner inline ownership input, agreement source-change conflict/revalidation, cash shift drafts and invoice metadata-only draft persistence are not fully protected by this batch. Shipments and permanent agreement/profit requests do not gain new durable idempotency from a UI lock. Review these before production acceptance.
- [ ] Next: POS metadata-only draft detection and persistence, then consolidated native verification and unresolved financial reconciliation risks.

No full CI, installer rebuild, operational data changes or release approval.


### Invoice metadata and cash shift protection checkpoint

- [x] Shared `invoiceDraftHasWork` detects customer/representative selection, discounts, payment mode and account, credit terms, cheque/mixed-payment fields and shipping metadata even with zero product lines. POS local session persistence, draft save admission, status, native close and new-invoice confirmation now use this same predicate. Existing durable draft schema already permits zero lines; checkout still requires actual items.
- [x] Confirmed sale clears active invoice customer, representative, billing, payment and shipping fields before asynchronous QR/receipt work. Receipt uses the committed transaction; a completed invoice should not become a phantom metadata draft. This deliberately requires fresh customer selection for a new invoice, in addition to existing representative selection.
- [x] Cash shifts register shared guard for draft fields and in-flight actions; explicit discard never submits. Synchronous lock blocks duplicate clicks, shop header scopes API requests, closing cash count is bound to the selected shift ID. Network/5xx uncertain results block further shift mutations until explicit independent review; read-only shift history remains accessible. No automatic retry or new server posting semantics.
- [x] Six focused cases in `tests/ars-invoice-metadata-cash-shift-guards.test.mjs` passed via JavaScript assertion adapter against exact committed source and extracted predicate. Test commit 91a72d9a. Not full native Node runner, TypeScript, browser or installed Windows acceptance.
- [ ] Verify all metadata-only draft save/restore paths, including zero lines, different payment modes, customer snapshots and close/new invoice, normal sale and receipt reprint, exact checkout retry. Test shifts with shop switching, stale shift replacement, failed responses, and counted cash fields. Verify previous safety regressions unchanged.
- [ ] Cash shift uncertain status and unsubmitted fields are component-local, not durable across forced sign-out, crash or device failure; acknowledgement is manual, not server-proven reconciliation. Individual partner inline ownership, durable refund uncertainty, and agreement source conflicts remain unfinished. Existing incomplete metadata (e.g. invalid customer or account) may require correction before durable save; no claim of complete protection.

No CI run, installer rebuild, deployment or business-data mutation. Next: partner inline ownership and durable refund reconciliation, then consolidated native tests.


### Individual ownership and mixed-invoice refund recovery checkpoint

- [x] Individual partner ownership input now uses controlled drafts with original baseline, dirty navigation protection, explicit discard, local conflict indication and synchronous update lock. Server optionally accepts expectedOwnershipPercent for compatibility with existing clients; the new editor sends it, and the comparison runs after the fenced shop partner row lock and before update/audit. Older clients omitting this field retain existing behavior.
- [x] Mixed-invoice refund creates a shop/invoice-scoped browser-local recovery marker before POST; failed storage prevents submission, and existing or malformed markers fail closed. No automatic refund replay. Exact confirmed response can retire its own marker; otherwise recovery can be reopened even if the invoice is now Refunded. Manager-only no-store read-only status endpoint queries the scoped normalized transaction table and denies status during database recovery. A recorded Refunded status plus explicit human reconciliation permits retirement of the device warning, not money or stock posting. Completed status does not authorize replay.
- [x] Six focused checks in `tests/ars-refund-recovery-ownership-guards.test.mjs` passed via JavaScript assertion adapter on committed source, including simulated storage survival, scope isolation, storage failures, marker comparison, endpoint and server lock source checks. Test commit 6d7c08d5. Native test runner, TypeScript, browser and live PostgreSQL/Windows behavior not yet verified.
- [ ] Verify ownership compare-and-swap, audit and conflict behavior with real competing authorized requests; verify refund response loss, restart, read-only reconciliation, shop isolation, malformed storage and actual ledger/stock outcomes. Do not simulate live money refunds with production data.
- [ ] Refund marker is device/browser-profile local, not server durable, not a cross-device or cross-tab atomic lock. It is written before the POST, not before physical money changes hands. Recorded invoice status does not prove the exact refund fingerprint or actual cash movement. Unresolved Completed or corrupt marker requires administrator reconciliation; no automatic retry or unsafe reset. Other refund entry points, forced security scope changes, backup/device loss and universal recovery remain separate coverage. Ownership stale check is opt-in for older callers and does not establish full revision-based concurrency protection.
- [ ] Proceed to consolidated TypeScript/build and native focused regression verification; fix observed failures before final full CI, package or release. No production data mutation, CI, installer rebuild or release approval in this batch.


### Consolidated verification entry point

- [x] Verified branch checkpoint 29973ab0; no version change.
- [x] Re-executed 23 existing regression cases from five committed test files against the current connected source using a JavaScript assertion adapter: workspace editor protection (3), navigation draft bridge (6), compact billing (3), directory/warehouse UI (5), dedicated partner workspaces (6). All 23 passed. This is additional to the 32 focused checks previously reported, not native Node/React/Windows acceptance.
- [x] Expanded `npm run test:interface` from 21 to 28 test files, preserving all original entries. Added `npm run test:workspace-guards` for the seven added protection suites (package commit db93af7c). The existing `npm test` and full CI workflow remain unchanged.
- [ ] Run `npm ci`, `npm run test:interface`, `npm run lint` and `npm run build` on an isolated checkout of this exact branch. Stop at first failure and retain the original diagnostic. No live database or installed runtime changes are required for these commands.
- [ ] Native verification blocker: this environment cannot resolve github.com for a direct git clone, so the complete repository/dependency tree could not be materialized for a native local build. Connected GitHub file access works. No native compilation or build result is claimed.
- [ ] Run full CI only after focused verification succeeds, then installed Windows acceptance and signed packaging under the existing release gates. No CI trigger, production data mutation or installer build in this checkpoint.


### Windows focused verification and line-ending correction

- User-supplied Windows Node v24.19.0 log at f6b2eb78: npm ci installed 367 packages, audit reported zero vulnerabilities, interface suite 139/140 passed. Single failure was the exact LF-only shop-switch source assertion in ars-scoped-refresh.test.mjs. Lint and build were not reached.
- Inspected committed App.tsx: the shop switch invalidates live hydration scope and sequence, clears hydratedScope, then selects the new shop inside guarded navigation. Corrected test input line-ending normalization without removing any assertion; added executed shop-switch regression checking invalidation order, denied navigation, unchanged shop, scoped account and unauthorized shop. All nine scoped refresh cases pass in the JavaScript adapter against both LF and simulated CRLF source (commit 31dc4992). No application code, permissions, or other tests changed. Actual Windows checkout line endings not independently inspected.
- Pending: rerun all interface tests (now expected 141), lint and production build on Windows. Full CI and installer remain deferred; no production data changes.


### Native Windows focused release gate passed

- User-provided Windows Node v24.19.0 verification at application commit 36ff3c7c: TypeScript --noEmit passed; interface suite 141/141 passed, zero failures/skips/cancellations; Vite transformed 2344 modules and built successfully; bundled server.cjs and recovery-advanced-controls.mjs built successfully. Earlier npm ci in the same unchanged dependency workspace reported zero vulnerabilities.
- Corrected the two PartialReceiptPanel unknown-value trim diagnostics with runtime type narrowing, retaining validation and refusing malformed quantity values; added assertions for malformed, empty and zero entries. No existing safety checks removed.
- Three pre-existing CJS empty-import-meta warnings remain in verify-backup.mjs, download-signed-update.mjs and verify-installed-release-readiness.mjs. Build success does not establish installed runtime or standalone maintenance acceptance.
- Focused Windows gate passed. Proceed with one full CI on unchanged application source. Still pending: full CI results, live isolated PostgreSQL and installed Windows acceptance, signed installer and release approval. No production data mutation.


### Full CI first attempt and regression assertion alignment

- Run 48387883610 at dba66e4d: Windows Node 22 and 24, database, maintenance, Mint script and hosted validation all passed. Application regression suite reported 1661 passed, 6 failed, 9 skipped of 1676. Aggregate validation failed; packaging jobs were skipped.
- Inspected each failure against current source. Four older test files expected exact superseded expressions. Retained the original safety requirements and updated assertions to require the shared full invoice draft predicate, database-versus-session distinction, refund discard confirmation and recovery-only submission block, email-busy profile navigation and explicit discard, and PO close lock/authorization/review guards. Other assertions remain unchanged. No application or workflow gate changes. Test-only commits 434940bc, 3e4f7a0c, f868bd75, e2fde474.
- All 20 cases in the four affected suites passed in the JavaScript assertion adapter against the current committed source (not native Node/CI execution). Full new CI required to establish actual pass. Previous successful validation jobs cannot certify a different commit automatically.
- No test removal, skip, business-data change or package approval. Trigger one new full CI for the corrected commit; do not rerun the old SHA.


### Advanced accounting UI completion branch — first batch

- Preserve fully passing candidate b62987a99b5ca71470d53b51898c2b0aa5bf6a65 (CI 48391436386, 11/11 jobs, 1667 passed, 0 failed, 9 skipped). Advanced UI changes are isolated on codex/windows-v1.0.12-accounting-ui and are not covered by that prior CI.
- [x] Audited existing accounting navigation, chart, account mapping, financial accounts, opening balances, ledger reporting, profit, cash flow, financial position, financial statements and inventory valuation. Older dialog layouts and uneven editor close protection remain.
- [x] Added AccountingEditorModal shared native dialog with branded bounded frame, focus restore, guarded Escape and header close. Chart account create/edit/defaults and read-only audit history, ledger mapping and financial account create/opening/transfer/handover use scrollable body and persistent footer. Chart baseline compares code/name/category/active; ledger mapping checks account/evidence; financial account editor checks mode-specific initial values. Explicit discard and synchronous busy locks; saved transfer remains accessible outside form without automatic resubmission. Original payloads, role checks, exact transfer identity and accounting rules retained. Commits abc3cec1, 16a71546, de9123d5, 3dc85c20.
- [x] Five new focused cases in tests/ars-accounting-editor-modernization.test.mjs passed in JavaScript assertion adapter including executed chart/mapping close behavior; test commit 060e2203. No native React, TypeScript or Windows build run.
- [ ] Next: opening balance wizard/review, reconciliation and documentary review, receivable/payable and position register, remaining read-only financial reports and valuation/history. Audit per-panel layout, dirty/active close and permission/error handling; do not redesign accounting semantics or hide required evidence.
- [ ] Run native focused suite plus existing relevant legacy suites and lint/build; check actual Windows viewport/focus, native desktop close, preserved request recovery and permissions, then full CI only after batch completion. Non-transfer account creation/opening balance uncertainty still needs independent reconciliation; no new server idempotency guarantee. Native dialog focus and overlapping nested dialogs not yet physically verified. No production changes.


### Advanced accounting UI — opening proposals and reconciliation

- [x] OpeningBalancePanel: bounded shared native modal for three-step proposal and saved proposal review, visible step indicator, fixed footer with debit and credit totals and explicit actions, submission only at final valid balanced step. Existing amount precision, eligible account rules, scope, exact saved request and no-activation response checks retained. Close uses explicit discard for edited proposal and decision evidence. Nested documentary review prevents parent close, review posting and comparison refresh while editor/lock/pending request is active. Child cannot start or post while parent decision is locked. Existing documentary retry remains in memory only; no durable recovery guarantee added. Commits 0c80b073, 530b1c54.
- [x] FinancialReconciliationPanel: shared native modal, disabled fieldset during load/save, footer with close and save, explicit discard for any changed input. Unconfirmed saved request visible outside modal, original exact-request retry and server confirmation/variance checks retained. Validation-rejected requests can return to the existing editor; no automatic ledger adjustment. Commit a2ca111e.
- [x] Four new cases in tests/ars-opening-reconciliation-ui.test.mjs passed in JavaScript assertion adapter (including actual extracted proposal close behavior). Commit f15f92ed. Together with prior five checks, 9 focused cases passed in simulation. No native React/TS/build or full CI run.
- [ ] Continue with receivables/payables, position register and historical/import review forms, then reporting presentation. Actual viewport, native modal interaction, nested review usability, retry outcomes and all legacy regression tests remain to be verified. Do not treat prior CI on b62987a9 as covering this branch.


### Advanced accounting UI — receivables, payables and carrying balances

- [x] ReceivableAgingPanel and SupplierPayablePanel: shared bounded due-date editor with fixed action footer, disabled fields during submission, explicit discard of unrecorded terms, guarded opener and active-operation workspace protection. Preserved owner/approval checks, minimum dates, evidence, exact saved payload and confirmation identity. Pending requests are visible outside the modal; no automatic retry or payment posting. Supplier order reconciliation uses the same bounded read-only dialog. Commits cf4bb87a, 083fe953.
- [x] PositionRegisterPanel: shared bounded carrying-balance registration editor, baseline captured for new or dated existing row, dirty detection of all six fields, explicit discard and locked submission. Existing negative amount/category constraints, date/evidence checks, immutable history, saved request and exact confirmation remain. Commit 11561504.
- [x] Four new focused cases passed using source and extracted-handler assertions in the JavaScript adapter (test commit e327cdd7). Total new accounting checks 13/13 in simulation. Complete filtered report exports remain unchanged. No native compilation or physical acceptance claimed.
- [ ] HistoricalSupplierRegister nested in payables still needs separate editor audit. Historical cost/import expense review, advanced financial statements and valuation/report layout remain next. Scope-forced unmount, cross-device pending recovery and storage availability are not newly solved; prior exact retry mechanisms retained.
- [ ] Verify legacy regression compatibility, native TypeScript and build, actual Windows keyboard/focus/scroll behavior and full CI once accounting UI scope is complete. Previous verified release candidate b62987a9 unchanged.


### Advanced accounting UI — historical supplier bills, costs and import expenses

- [x] Historical supplier draft registration, independent review and explicit activation separated into bounded branded dialogs with fixed footer and unsaved-work confirmation. Prevent overlapping editors; retain original amount rules, independent approval, activation evidence and exact saved draft recovery. Historical supplier settlement uses shared modal, preserves existing uncertain-payment lock and original payment validation, clears confirmed payment inputs. Parent payable refresh consults workspace guard. Commits 9d7ceac0, 0efd5630, baef6c2b.
- [x] Historical invoice cost correction uses shared modal, fixed save/cancel footer, original/current unit costs and correction history; guard close and retain exact saved correction identity and expected-cost comparison. Commit edfa2290.
- [x] Import expense linking and creditor settlement use bounded editors; preserve existing landed-cost cap, evidence, approval and payment rules. Inline obligation registration/review now has draft guards and explicit discard, and shipment change/refresh consults the shared bridge before replacing nested work. Commit 5b00bb5e. Inline obligation registration/review is still not a shared popup and requires further layout refinement.
- [x] Four new cases in tests/ars-historical-import-accounting-ui.test.mjs passed in source/extracted-handler adapter (e7f75978). Total new accounting UI checks 17/17 simulated. No native compile/build/CI or installed acceptance.
- [ ] Remaining: final obligation form layout, financial statement/report presentation, inventory valuation and receipt history, audit all existing legacy regression assertions and native build, visual acceptance. Historical supplier settlement pending payment still memory-only; uncertain review/activation outcomes are not new durable server reconciliation. No financial calculations or production activation policy changed. Previously passing candidate remains untouched.


### Advanced accounting UI — creditor obligations and reports

- [x] Creditor obligation registration and independent approval/rejection now use bounded shared accounting modals with fixed actions, busy fieldsets and explicit discard. Opening an obligation editor also blocks shipment changes/refresh; saved requests remain visible for exact retry after the modal closes. Existing submission bodies, approval role, evidence and separate creditor-payment semantics retained. Commit f203eaec.
- [x] Added AccountingReportLayout shared report headings, metric cards, toolbar and table styles. Applied to general ledger/trial balance, management profit and loss, recorded cash flow, financial position, financial account statements and inventory valuation. Profit summary reuses original report lines (including unavailable values), financial position retains provisional labels, inventory shows unavailable totals instead of zero. Receipt cost history now uses the same read-only bounded modal. Commits 35abecfe, cf54b30b, 912b219b, b049ef56, 1ca035c9, f752a302, f07ced95.
- [x] Cash flow data now keyed by authentication, shop, selected dates and refresh revision, with matching period and group-array response checks. Verified existing backend financialCashFlow returns fromDate, toDate and groups. No change to financial calculations or exports, nor to provisional report warnings and export scope.
- [x] Existing four historical/import cases rerun with strengthened obligation-open guard (5e66431b). Four additional report layout/scope assertions passed in JavaScript adapter (ed7cbe7b). Combined new accounting UI coverage 21 distinct cases passed in simulated/source verification across five suites. No native compilation, browser or full CI for this branch.
- [ ] Final accounting-wide audit: verify remaining representative accounts/logins, cash handover, cheque, settings and overview consistency and remaining legacy tests; consolidate focused suite and run native TypeScript, build and UI checks. Physical Windows acceptance, actual report/PDF/Excel output and full CI still required. Existing passed b62987a9 candidate untouched. No claim of accounting activation or certified financial statements.


### Advanced accounting UI — final source audit and focused release gate

- [x] Representative cash account assignment and representative login authorization use the shared bounded editor, visible footer, synchronous lock and unsaved selection confirmation. Original eligibility, unused zero-balance account and identity-link constraints preserved. Commits 6eb40008, 54d39cc8.
- [x] Existing customer/supplier cheque posting and cash handover editors already use the branded frame, guarded confirmation and operation locks; retained instead of rewriting. Supplier cheque audit history now uses shared read-only modal. Financial overview receives consistent report heading, operational scope notice and responsive expense controls; calculation and export logic retained. Commits 9b7c204e, 23bfb730.
- [x] Three additional source assertions passed in JS adapter (66cbaad0). Total 24 distinct new cases passed in adapter across six suites during development; not a consolidated native run. Added test:accounting-ui and appended six suites to test:interface (34 suite files, expected 165 cases assuming baseline 141) at 8a591963. No existing test removed.
- [ ] Native Windows focused gate on this branch: git fetch, checkout detached in existing isolated verification worktree; npm run lint, npm run test:interface, npm run build. Dependencies unchanged. Resolve real errors and any superseded legacy assertions without weakening safeguards. No CI triggered until focused acceptance. 
- [ ] Actual installed Windows visual acceptance at small and normal viewport, keyboard focus/close and nested documentary/creditor workflow, offline/restart recovery, report export and physical printing. Shared native dialog behavior and browser/WebView discard prompts not physically verified. Historical settlement and documentary review uncertain request recovery remain memory-based, not newly crash-durable. Source modernization is implemented for the targeted accounting areas but not production-approved or accounting-activated.
- [ ] Prior passing release branch codex/windows-v1.0.12-reliability at b62987a9 remains unchanged. Incorporate this branch into the release only after verification; run final complete CI on the resulting candidate before preparing the signed offline installer.


### Focused compatibility and transfer confirmation audit

- [x] Rechecked backend transfer response contract: new and replayed operations return sourceId = transfer-<shopId>-<requestId> and boolean replayed. FinancialAccountsPanel previously treated any successful HTTP status as confirmation. Now requires both exact identity and replay flag before clearing persisted request (d35b0e6d). Mismatched, incomplete or unsuccessful response retains exact request; no change to backend accounting or retry semantics.
- [x] Added executed extracted-handler test covering wrong shop identity, empty/incomplete success, unsuccessful response, new committed response and replayed committed response. Six cases in existing accounting-editor-modernization suite passed in JS adapter (d6b462b6). Combined distinct new accounting checks now 25; expected native interface count 166 (141 baseline plus 25).
- [x] Re-ran 11 existing cases from financial editor UI, cheque unsaved editor and workspace editor protection suites against current GitHub source in adapter. All passed without changing their assertions. This is not a native full test run.
- [ ] Direct repository checkout from assistant environment failed DNS; native Windows verification not yet received. No new CI started and no changes to installed application. Proceed with previously supplied isolated PowerShell gate on latest accounting UI branch head, then full CI only after successful focused verification.


### Native Windows accounting UI focused gate passed

- User-supplied PowerShell log from isolated ARS-Verification-20261210-005424 worktree confirms c518a3112b9779fef8e52606248249a03f9ed725, TypeScript no-emit success, 166/166 native interface tests passed (0 failed, skipped or cancelled), Vite production build (2346 modules, 2.59s), server.cjs and recovery-advanced-controls.mjs successfully generated. Existing three empty-import-meta CJS warnings remain in verify-backup, download-signed-update and verify-installed-release-readiness; not new failures.
- Branch comparison against prior fully verified b62987a9 candidate: accounting branch ahead 44 commits, behind 0 at c518a311. No server/backend or dependency lockfile changes. Preserve older candidate unchanged; run final full CI directly on accounting branch by explicitly adding it to the existing workflow's restricted push branch list. No jobs or assertions weakened.
- Native automated focused gate passed; real installed Windows visual/focus/close behavior, physical invoice printing, report output, email/backup/restoration and signed offline package acceptance remain pending. No production approval or activation.

## Identity, automatic email and cloud
Prior live Google authentication, device authorization and cloud account verification were reported successful; owner email/password recovery regression tests passed. Earlier installed recovery-status showed both email and offline recovery disabled. These do not establish live installed email delivery or recovery.
- [ ] Owner registration, verified email, registration confirmation/welcome, password reset OTP and device authorization; no customer SMTP configuration burden. Distinguish owner notifications from customer/staff recipients, enforce consent and scope.
- [ ] Invoice PDF emails with professional content; payment/refund notifications and owner business summary; durable outbox, no duplicate emails on retry, safe offline queue and delivery failure visibility.
- [ ] Automatic local and encrypted cloud backup, Google Drive account binding, frequency and retention, actual restore with uploads, checksum, correct owner and database identity; foreground scheduling defers background tasks (15-second initial delay) without starving backups.
- [ ] Reinstall/replacement computer: verify owner, discover latest authorized backup, restore into isolated candidate and verify business contents before protected activation; never overwrite a newer local database automatically. Existing production policy gates must remain until supported native acceptance.
- [ ] Offline billing, network outage/reconnect, backup age and quota behavior, lost device, revoked credentials, wrong owner, tampered archives and interrupted restore.

### Account and recovery implementation checkpoint (2026-12-09)

- [x] Managed recovery OTP delivery and local Forgot Password integration, trusted staging owner approval/invitation issuance and reviewed expired-invitation replacement are present in source. This does not certify hosted email delivery or installed registration.
- [x] Account reconnection can discover a complete-format backup and request exact, owner-confirmed guided preparation. The existing native cutover/rollback coordinator has terminal-journal acknowledgement protection and interrupted readiness completion review.
- [x] Focused recovery acceptance procedure recorded in [Windows cloud recovery acceptance](windows-cloud-recovery-acceptance.md), with 14 required scenarios and an evidence template. Eight accumulated test paths verified to exist on the development branch. No new execution result from preparing this procedure.
- [ ] Execute accumulated focused regression batch, full TypeScript/build validation, hosted staging and disposable Windows tests. Previous passing isolated tests are not final-candidate acceptance.
- [ ] Supply and verify a disposable installed Windows acceptance harness for the internal protected cutover/rollback/restart coordinator (CR06–CR12). Production selection stays disabled. The existing native gate test alone is insufficient.
- [ ] Prove safe post-restore writable backup reconnection, daily backup continuity and replacement-device approval when the original device is unavailable. Read-only recovery is not ongoing writable backup, and email alone cannot restore encrypted keys.
- [ ] Review production activation only after required acceptance, on a new immutable signed release candidate. Existing release policies, CI suites, owner and native protection checks remain intact.

Development can proceed with independent UI work while these acceptance dependencies are tracked; do not mark the recovery phase production-complete.

## Entire business acceptance
Use synthetic data until production approval. For each feature test create/edit/view/search, permissions, cancellation, validation, persistence after reopen, and resulting ledgers/stock; exercise failures and duplicate submission as appropriate.
- [ ] Product/barcode/variant/shared Box/Piece stock, receiving/adjustments, low stock and stock valuation.
- [ ] Customers, sales representatives, credit limits, customer advances, collections and ledger history.
- [ ] Quotations to invoice, discounts, mixed cash/bank/cheque/credit checkout, unique incrementing invoice numbers and no reuse, sales returns/refunds after subsequent payments and cleared cheque reconciliation.
- [ ] Suppliers, purchase orders, import shipments, receiving, landed costs, supplier payments and purchase returns.
- [ ] Cheque lifecycle, cash/bank transfers, representative cash handover, expenses, salaries, partner capital/ownership and profit allocations; verify balanced accounting and refund-aware reports.
- [ ] Excel/PDF/CSV exports across business modules, invoice PDF and physical black/white continuous-feed 24 × 27 cm print: header/footer, page numbers, signature position, sales rep, no clipping, multi-page item lists.
- [ ] Role/shop isolation, license expiry behavior, credential/recovery security, audit logs, dependency and security review (including prior dependency and CJS import.meta warnings: investigate impact, do not silently suppress).
- [ ] Microsoft Word-style close choices for each supported editor, save/discard/cancel and explicit transaction uncertainty. Existing invoice draft coverage does not imply every editor is covered.

## Final release evidence
- [ ] All release-critical items resolved or explicitly deferred by owner with documented impact; no silent omission.
- [ ] Focused verification and full existing CI on final commit; record run IDs and failures/fixes, no weakened test suites.
- [ ] Verified source and native artifacts, offline dependencies, signed internal offline installer, checksum and publisher signature, supported update/rollback and interrupted update recovery.
- [ ] Actual Windows installed acceptance including fresh install and preserved-data update, offline use, recovery, printed invoices and live email/cloud; document test data and exact build identity.
- [ ] Obtain explicit release approval before production feed/publication. A healthy database, source build, signed internal installer or passing CI alone is not production approval.


## Business logic and monetary precision audit — batch 1

- Preserve accounting UI candidate 004d1b73106479f3459b2a141c20318a45f8d3f4. Business logic fixes are isolated on codex/windows-v1.0.12-business-logic; do not publish any installer before this audit and acceptance.
- Independent extracted-code audit on the previous candidate: 31,408 shared Box/Piece stock cases, 2,020 import charge allocation cases, 2,439 partner profit allocation cases and 19,800 mixed-payment allocation cases passed. Tax half-up reference found 1,184 discrepancies across 140,000 cases (positive subtotal 1–20,000 cents and seven integer percentages). Example Rs 13.25 × 18% should round to Rs 2.39, not Rs 2.38. Credit-limit strict binary equality rejected valid Rs 1.13.
- [x] Invoice totals now normalize decimal amounts into BigInt cents and calculate percentage tax and final totals with exact integer ratios; positive half-cent ties round up, negative ties preserve existing Math.round direction. Existing tax base (after item discounts, before invoice-wide discount) unchanged pending approved business tax treatment. Shared moneyPercent and appliedInvoiceDiscount helpers align POS percentage discount preview with server; persisted invoice and quotation discounts reflect applied cap, not uncapped input. Invoice server rejects nonfinite, negative, >Rs 1 billion or fractional-cent requested invoice discounts and requires exact normalized percentage match. Quotation preview and payload use same cap. Commits bf3aa0bb, c00f2876, b6fec2b0, c20fe8b9.
- [x] Credit-limit backend decimal precision check aligns with existing API tolerance (9d65ba5e). No change to zero-limit policy or customer authorization.
- [x] Existing four invoice-totals tests plus three expanded tests passed via JS adapter, including all 140,000 former tax cases (0 discrepancies) and 1,287 fractional-percentage combinations; 98940d09. Two new persisted-discount/credit-limit source and extracted mocked handler tests passed (c56fddf0). All nine cases passed in adapter, not native TS/node/PostgreSQL or installed acceptance.
- [ ] Continue shared line-level monetary calculations: current callers still multiply binary floating-point prices, quantities and discount percentages before rounding, so replacing final roundMoney alone does not ensure exact line results. Review line discounts, historical saved monetary snapshots and PDF/report reconciliation; do not rewrite past invoices. Check amount bounds and safe-integer conversion at API/storage limits. Then audit weighted average receipt costs, partial returns, supplier and customer balances and all journal postings. Existing general ledger activation, statutory salary posting, employee advances and statutory settlement gates stay closed. Customer advance backend requires active accounting. Refunds after collections require verified reconciliation.
- [ ] Native focused regression, complete business-cycle simulation against disposable PostgreSQL, independent tax and credit policy review, then final full CI and signed installer acceptance. Do not treat the previous candidate CI or nine adapter cases as financial certification.


### Business logic and monetary precision audit — batch 2: line pricing

- [x] Shared invoiceLinePricing computes gross cents, percent-adjusted net (half-up), fixed discount capped at that net, final line amount and total discount. Percent and unit price use stored two-decimal precision. sumMoney adds cents; moneyTimesQuantity multiplies decimal unit cost before rounding. MAX_STORED_MONEY matches NUMERIC(12,2). Commits 4bc44a56, 143028a9.
- [x] Direct invoice and new quotation creation now use shared arithmetic, validate persisted precision/range and canonical discounts. Direct checkout rejects invalid catalogue price/cost rather than silently changing an agreed rate. New quote fixed discount exceeding the rounded net still rejected. POS and quotation previews use the same helper; editable discount inputs round to stored two decimals. Existing invoice-wide tax base unchanged. Commits 0dc61a5e, 927ba413, a55d6b03.
- [x] Server-assigned lineMathVersion=1 identifies new invoices; newly generated quotation items carry the version in existing JSON. Accepted quote conversion retains agreed totals and propagates version for entirely marked quotations. Locked checkout checks quote version and, for marked invoices, verifies stored-field precision, line subtotal and total identity before stock/financial writes (a9e40f0e). Request replay returns previously committed result before new admission. No schema rewrite or historical data migration.
- [x] Marked invoice PDF, thermal and receipt display and sales/product revenue and margin use the same line math. Unmarked historic reprints and existing historic report formulas retained (fe4668c1, 63219ca7, 496aa2aa). Not all return, tax allocation, export, cost correction and journal paths have yet been reconciled; financial reporting remains provisional.
- [x] Five cases in tests/ars-invoice-line-precision.test.mjs passed in extracted JS/source assertion adapter, including 42,000 independent line arithmetic and saved-field reproduction combinations, fractional and capped discount edges, signed unit cost rounding, source admission and marked-vs-legacy revenue/margin checks (ad59bdb7, a805e6e3). 140,000 tax cases passed in prior batch. Native TypeScript, existing source regression assertions, full database integration and actual PDF/reprint acceptance still pending. No CI run for these ordinary development commits.
- [ ] Next: audit actual purchase receipt and inventory weighted-average calculations against independent exact rational reference; verify partial receipts, cost precision, returns, valuation and stock conservation. Review remaining business logic (customer/supplier reconciliation, refunds, payroll/GL activation gates, full wholesale cycle) before production approval. New line discount normalization chooses nearest cent for adjusted percentage net before fixed discount; preserve this documented policy unless independently approved change. Tax treatment and zero-credit policy still awaiting business review. Do not modify older invoices or bypass accounting activation.


### Business logic and monetary precision audit — batch 3: inventory receipt cost and valuation

- Reviewed existing approved-import partial-receipt cost allocation and weighted-average carrying value. Independent BigInt rational reference matched 54,940 individual partial allocation cases and 12,400 weighted average cases before boundary changes. Allocation conserves the approved line cost across split receipts. Two-decimal carrying cost records its rounding difference rather than pretending inventory value is exact at arbitrary unit precision.
- [x] Explicit signed-32-bit PostgreSQL inventory quantity limit, receipt overflow and aggregate variant stock validation before receipt writes; positive incoming stock whose weighted rate would round to zero is rejected, retaining existing transactional rollback. Commits 17028d9b, d9918a88.
- [x] Inventory valuation multiplies validated unit cents by canonical base quantity with BigInt, flags invalid/missing costs or unrepresentable lines, treats zero quantity as zero value, and rejects totals beyond a conservative number-valued report precision bound. Filtered displayed/export totals sum cents. No change to current cost basis or approved import history; no new schema or data migration. Commits 9b610d77, 20eb64b5, 8dc86c3b, dcc93602.
- [x] Five focused tests in tests/ars-inventory-cost-precision.test.mjs (e7dfde46) passed in extracted JS/source assertion adapter. 54,940 allocation and 12,400 weighted-average reference scenarios rechecked; sub-cent results now reject as intended, all other computed values and rounding differences match. Native Node/TypeScript, PostgreSQL integration, exports and actual installer testing remain pending.
- [ ] Significant unresolved business rule: ordinary local purchase receipts currently increase quantity without changing carrying cost; approved imports update weighted-average cost. Active receipt journal deliberately rejects ordinary receipt whose purchase cost differs from carrying value. Need coordinated local receipt costing, durable cost history and journal treatment before certifying stock/profit accuracy. Review existing migrations, recovery schema requirements, purchase returns, cost corrections and history/report integration before implementation. Do not silently modify historical costs or bypass active-accounting gates.
- [ ] Continue local purchase costing and return reconciliation, then native focused tests and complete synthetic business cycle. Prior line-pricing work was already present at f1144c3a when this batch started; its native verification remains pending. No CI run or production data changes in this batch.


### Business logic and monetary precision audit — batch 4: local purchase receipt costing

- [x] Ordinary Warehouse Receiving now uses the exact agreed purchase-unit price × verified receipt quantity, then weights the received goods value against existing base-unit stock and carrying cost. Approved imports continue to use approved landed-cost allocation. Registered shipments without an approved landed-cost snapshot are blocked; shipment registration now takes the same PO row lock as receiving and retains writer-fence checks. Commits e7275269, 75fd6a42, 4a66026a.
- [x] Durable local before/after costing record uses existing ars_receipt_cost_entries; migration drops NOT NULL on approval_id, retaining its foreign key and existing import records. Null approval identifies local costing, not fabricated shipment approval. Cost row, stock, receipt and optional journal are written in one transaction. Existing import return verification still requires the original approval identity. History uses a left join and labels local vs imported receipts; older receipts lacking cost records, manual changes and sales returns remain excluded. Commits 3b723788, c5c7bf11, f14904a6.
- [x] Active receipt journal verifies local goods value equals PO cost, base quantity conversion and before/after carrying-value change minus actual cost equals recorded rounding. Existing balanced journal builder classifies rounding separately, supplier goods credits remain original goods cost, no artificial import funding. Existing cutover gate remains closed; no new production accounting activation.
- [x] Purchase-return admission validates stored carrying rate before converting to cents (2c5d0192); existing stock/received limits, cumulative supplier-credit cap, payable/advance split and variance journal rules preserved. Existing approved-import history/charge recovery controls unchanged.
- [x] Three focused cases in tests/ars-local-receipt-costing.test.mjs passed in JS adapter (e6d6ae25), including 800 purchase-unit/factor/split combinations and worked inventory/return conservation example. Existing inventory-history UI assertion expanded to require local/import distinction, historical exclusions and read-only behavior (72f8c9dd). No native Node/TypeScript or PostgreSQL transaction execution in this batch.
- [ ] Mandatory native and disposable PostgreSQL acceptance: schema upgrade from existing import-only table (including backup/restore and previous-version rollback compatibility), new local and import receipts with changed rates, multiple lines of same product and variants, concurrent shipment registration vs receipt, partial receipts, replays and rollback after journal failure. Legacy full-order receipt function is not converted; public route is already disabled. Existing historical local receipts are not backfilled or reconciled by this change. Existing receipt replay key semantics still require audit for changed payload reuse. No CI started or production records modified.
- [ ] Next: actual supplier return and credit reconciliation, sales returns/refunds and customer allocations; verify balanced journals and reports in a disposable full business-cycle simulation. Accounting activation and statutory posting remain separately gated.


### Business logic and monetary precision audit — batch 5: supplier transaction chronology

- [x] Shared supplier order balance computation rejects any reversed order-linked payment, full or partial receipt, return or return refund before calculating allocatable balances. Reconciliation already flagged these sources; new allocations now fail closed too (e09aa440).
- [x] New purchase returns refuse posting dates preceding later order-linked supplier journals, matching the existing supplier refund chronology guard; exact request replay remains unchanged. Transaction rolls back before stock or journal mutation (8c499a37).
- [x] Three focused mocked transaction tests added (e16e0668); all three passed in a JavaScript extraction adapter using the fetched function bodies with TypeScript annotations removed. This is not native Node/TypeScript or PostgreSQL verification.
- [ ] Verify SQL behavior against disposable PostgreSQL including reversal and chronology isolation, all callers, receipt and payment date policies, historical coverage and concurrent posting/reversal. Review return-credit provenance after advances are reapplied, then customer returns and refunds. No CI, production data changes, installer release or accounting activation in this batch.
