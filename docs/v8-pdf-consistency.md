# V8 PDF consistency pass

- Shared A4 landscape report PDF and browser report print: compact branding, up to five summary metrics per row, measured columns in PDF, repeated PDF table headings, numeric alignment and totals restricted to the known additive customer outstanding/collection registers.
- Payment receipts, supplier/expense/refund/recovery vouchers, representative handovers, payslips and monthly payroll: common fixed footer and reserved footer region; receipt/voucher field pairs measured before pagination.
- The invoice renderer retains its approved 240 x 270 mm continuous paper calibration and original fixed header/footer. No change to invoice numbers, financial amounts, document access or historical snapshots.
- Test the screenshot fixture, wide reports, long names, no records, multiple pages, original and reprint invoice, receipts and payroll on both Windows and Linux Mint. Browser print pagination depends on the browser; PDFKit reports provide explicit page counts.
- Full CI and rendered/physical acceptance remain required. This pass does not claim that every independent browser print path has been verified.
