# Windows reliability: unsaved work and safe application close

Status: design and acceptance contract; not implemented. Keep independent of the
read-response cancellation correction being verified in focused acceptance.

## Evidence from the existing application

- POSView keeps invoice drafts in sessionStorage under an operator/shop key.
  It persists the exact pending checkout request before submitting and offers
  exact retry after an uncertain checkout. A confirmed sale clears the draft.
  Do not remove or weaken these existing protections.
- Session storage is tab-local, not a guarantee of restoration after native
  window or process termination. The saved fields do not cover all current
  edit states (for example payment method and selected account).
- App conditionally mounts POSView and QuotationView by active tab. Closing
  another tab can still lose an earlier invoice draft; a close check restricted
  to the currently mounted screen is insufficient.
- QuotationView has separate in-memory composing/saving/conversion states.
- Native OnFormClosing starts authenticated server shutdown directly. WebView2
  web messages and host objects are disabled. Preserve the constrained local
  origin and do not create a general-purpose native command bridge.

## Design requirements

1. Keep separate state for (a) unfinished editable work, (b) durable saved
   drafts, (c) in-flight submissions and (d) submitted but unconfirmed business
   operations. The last two are never disposable draft states.
2. Maintain an application-level registry scoped to authenticated user and
   shop, including work from inactive tabs. Register actual document data,
   not merely focus, a selected tab or a generic form input event.
3. Persist saved drafts in a protected, durable, versioned store with explicit
   ownership validation on read, save, and delete. Choose the storage
   mechanism after reviewing the installed runtime, authenticated API,
   backup behavior and multi-user access. Do not silently move customer,
   cheque or pending transaction data into indefinite browser localStorage.
   No passwords, session tokens or recovery keys in draft payloads.
4. For each supported editor define exact draft fields, validation and dirty
   baseline. Invoices must preserve line units, quantities, prices, discounts,
   customer, representative, shipping and supported payment selections.
   Restore against current catalog, permissions, stock, and account state;
   never post automatically. Existing pending checkout request identity
   must be preserved separately, with exact reconciliation/retry only.
5. Native close first requests a bounded, narrowly scoped close decision from
   the trusted main renderer. It must distinguish clean, dirty, pending
   operation, and unavailable state. No network-supplied native commands,
   no arbitrary host object access; verify origin and exclude print popups.
   A stale or timed-out renderer response cannot certify a saved draft.
6. Ordinary dirty close: Save draft / Don't save / Cancel. Save must verify
   durable persistence before closing; failure leaves the editor available.
   Discard only unfinished work explicitly chosen by the user. Cancel keeps
   the window and its edits. Already saved unchanged drafts and clean
   workspaces do not require an additional prompt.
7. A posting operation in flight prevents ordinary discard and closing until
   its outcome is verified or its uncertainty is durably retained and handled
   by the existing recovery policy. A draft never allocates an invoice number,
   deducts stock, posts a payment, or creates ledger entries.
8. After the user authorizes closing, freeze editor admission, complete the
   existing authenticated server shutdown, and require the existing verified
   close result. Draft saving must not authorize a busy database checkpoint.
   If closing fails, retain all database evidence and do not pretend success.
9. Windows shutdown/restart has a limited deadline. Preserve last verified
   draft automatically where possible, but never claim an interrupted save
   succeeded. Do not bypass the existing native shutdown protections.
10. Offer unfinished work only after authentication and current shop/role
    authorization. Restore into an editable draft; never silently resubmit.
    Separate any unresolved checkout from ordinary draft recovery.

## Required acceptance matrix

| Scenario | Required result |
|---|---|
| Empty billing screen / clean dashboard | No prompt, normal close and restart |
| Edited invoice | Three choices, no business side effects |
| Cancel | Same window, values and editing context remain |
| Save draft then reopen | Same user/shop can restore all supported fields |
| Discard then reopen | Only chosen unpaid draft removed |
| Invoice draft then switch tabs | Close still detects draft; navigation cannot silently lose it |
| Draft storage write fails | No successful save indication or silent loss |
| Login as another user or change shop | No disclosure, restore or deletion of the other scope |
| Stock/price/role changed while closed | Revalidate and show changes, no auto posting |
| Checkout in flight / response lost | No discard, retain exact request identity; no duplicate sale |
| Confirmed checkout | Never recover as ordinary unpaid invoice; no duplicate posting |
| Quotation composing or converting | Distinguish editable draft from pending write |
| Native PDF preview close | No parent close prompt or server shutdown |
| Renderer unavailable or unresponsive | Bounded clear failure path, no fabricated save or clean receipt |
| Sleep/wake and Windows restart | Preserve verified work and existing database checks |
| Normal close after update polling | Must produce a drained checkpoint and reopen |
| Real interrupted transaction | Must still be blocked by existing protection |

Run component and real Windows/PostgreSQL acceptance before distribution. Test
actual native window X interaction on a physical Windows PC before declaring
this feature complete. Product edits, collections and payment forms require
their own field audit and registration; do not claim global coverage until
they are integrated and verified.
