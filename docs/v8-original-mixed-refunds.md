# Original mixed-payment cancellation

- A full refund can reverse original cash/bank checkout collections only, after pending cheques are resolved and before later or cleared-cheque collections. Explicit refundFundsConfirmed=true is required at the protected API; the cashier must confirm funds are actually returned. This is an accounting record, not a bank transfer integration.
- Each outgoing movement uses the immutable original collection ID as source; original receipts and invoice snapshots remain intact. Cancel only the unpaid debt, reverse original collection journals if active, and reverse the original sale through the existing full refund transaction.
- Original accounts must be active, correctly typed and have available funds after reservations. Duplicate, historical, partially returned and later-collected invoices remain fail-closed.
- Customer statement credit reduction excludes the returned immediate funds (already shown as collections). Other collection reports still need refund-aware display; operator confirmation UI and later-payment refunds remain open.
- Added unit and PostgreSQL checkout regression coverage; execution pending consolidated CI. No schema migration or activation.
