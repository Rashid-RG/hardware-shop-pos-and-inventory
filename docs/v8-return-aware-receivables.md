# V8 return-aware collections

- Direct invoice collections and FIFO subtract posted receivable reductions before accepting funds; payment receipts retain original invoice totals and separately identify return credits.
- Aging, overdue policy and outstanding register exports use the same reductions. Existing payment receipt snapshots and invoice totals are unchanged.
- Posted partial returns update payment status and the recorded customer balance transactionally.
- Existing conservative pending-cheque and full-refund locks remain in place. Customer history reconstruction, other legacy UI previews, mixed-payment cash/bank refund posting, and PostgreSQL integration verification remain open.
- Added targeted regression tests; no migration or production activation.
