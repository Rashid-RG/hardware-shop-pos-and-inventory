import test from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import {renderArsInvoicePdf} from '../src/utils/arsInvoicePdf.ts';

test('electronic copy notice appears once before signatures only on email PDFs', async t => {
  const calls = t.mock.method(PDFDocument.prototype, 'text').mock;
  for (const paper of ['ARS-240x270', 'A4']) {
    for (const count of [1, 100]) {
      for (const emailCopy of [false, true]) {
        calls.resetCalls();
        const invoice = {
          date: '2026-12-21', invoiceNumber: 'TEST-001', paymentMethod: 'Credit Account',
          subtotal: 100 * count, total: 100 * count,
          items: Array.from({length: count}, () => ({
            productName: 'Sample', variantSku: 'TEST', quantity: 1, sellingPrice: 100,
          })),
        };
        const pdf = await renderArsInvoicePdf(invoice, 'ARS Distributors TEST',
          {emailCopy, copyType: 'Original Copy', printSequence: 1, watermarkText: 'ORIGINAL COPY'},
          null, undefined, undefined, paper);
        assert.equal(pdf.subarray(0,5).toString(), '%PDF-');
        const lines = calls.calls.map(call => call.arguments[0]);
        const pages = lines.filter(line => /^Page \d+ of \d+$/.test(line));
        assert.ok(count === 1 ? pages.length === 1 : pages.length > 1);
        assert.equal(lines.filter(line => line === 'DIGITAL COPY').length, emailCopy ? pages.length : 0);
        let start = 0;
        for (const page of pages) {
          const end = lines.indexOf(page, start);
          const marks = lines.slice(start, end).filter(line =>
            line === 'DIGITAL COPY' || line === 'VERIFY BEFORE PAYMENT');
          assert.deepEqual(marks, emailCopy ? ['DIGITAL COPY', 'VERIFY BEFORE PAYMENT'] : []);
          start = end + 1;
        }
        assert.equal(lines.includes('CUSTOMER INVOICE - DIGITAL COPY'), emailCopy);
        const heading = 'SYSTEM-GENERATED ELECTRONIC COPY';
        assert.equal(lines.filter(line => line === heading).length, Number(emailCopy));
        assert.equal(lines.some(line => line.includes('handwritten signature')), emailCopy);
        assert.ok(lines.includes('Authorized By'));
        if (emailCopy) {
          assert.ok(lines.indexOf(heading) > lines.indexOf('Balance Due'));
          assert.ok(lines.indexOf(heading) < lines.indexOf('Prepared By'));
        }
      }
    }
  }
});
