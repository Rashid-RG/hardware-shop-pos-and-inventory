# V8 refund and cheque safeguards

- Full invoice refund is rejected after any posted partial return to prevent double stock restoration and duplicate original journal reversal.
- Partial return is rejected while the named customer has Received or Deposited cheques, including cheques against other invoices. This is intentionally conservative until return-aware customer and invoice allocation is integrated.
- New invoice-linked cheque registration is rejected for previously partially returned invoices because the existing allocation reads the original invoice total.
- Existing mixed-payment full-refund safeguards and activation locks remain in place. No cash or bank refund, cheque cancellation, or journal is fabricated.
- Added targeted guard regression tests. Full mixed-payment refund posting, customer credit allocation, return-aware collection reconciliation, PostgreSQL concurrency tests and consolidated CI are still required.
