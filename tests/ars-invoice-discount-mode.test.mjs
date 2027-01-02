import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appliedInvoiceDiscount,moneyPercent,invoiceTotals} from '../src/utils/invoiceTotals.ts';
const pos=readFileSync(new URL('../src/components/POSView.tsx',import.meta.url),'utf8');
const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const totals=readFileSync(new URL('../src/utils/invoiceTotals.ts',import.meta.url),'utf8');

test('cashier can choose fixed or percent invoice-level discount in final payment review',()=>{
  assert.match(pos,/id="pos-discount-amount"/);
  assert.match(pos,/id="pos-discount-percent"/);
  assert.match(pos,/aria-label="Invoice discount type"/);
  assert.match(pos,/id="pos-cart-discount-input"/);
  assert.match(pos,/discountMode === 'percent'/);
  assert.match(pos,/setDiscountInput\('0'\)/);
  assert.ok(pos.indexOf('id="pos-cart-discount-input"')>pos.indexOf('id="pos-review-backdrop"'));
});
test('discount percentage becomes money before API checkout and cannot exceed the item subtotal',()=>{
  assert.match(pos,/Math\.min\(100, normalizedDiscountInput\)/);
  assert.match(pos,/const cashDiscount = appliedInvoiceDiscount\(subtotal,/);
  assert.match(pos,/moneyPercent\(subtotal, Math\.min\(100, normalizedDiscountInput\)\)/);
  assert.match(pos,/const taxRate=activeShopProfile\?\.taxRate\?\?taxConfig\.taxRate/);
  assert.match(pos,/invoiceTotals\(subtotal, taxRate, cashDiscount\)/);
  assert.match(pos,/discountAmount: cashDiscount/);
  assert.match(server,/const expectedAmount = moneyPercent\(subtotal, percent\)/);
  assert.match(server,/const appliedDiscount=appliedInvoiceDiscount\(subtotal,requestedInvoiceDiscount\)/);
  assert.match(server,/invoiceTotals\(subtotal, shopProfile\?\.taxRate \?\? db\.settings\.taxRate, appliedDiscount\)/);
  assert.match(totals,/return money\(requested > subtotal \? subtotal : requested\)/);
  assert.match(totals,/subtotal - appliedDiscount \+ tax/);
});
test('invoice discount type resets for a new customer invoice and includes a visible amount preview',()=>{
  assert.match(pos,/setDiscountMode\('amount'\)/);
  assert.match(pos,/Discount is limited to/);
  assert.match(pos,/formatMoney\(cashDiscount\)/);
  assert.match(pos,/Invoice discount percentage/);
  assert.match(pos,/Invoice discount amount in rupees/);
});

test('A4 reprints retain the exact entered discount type through the persisted invoice metadata',()=>{
  const pdf=readFileSync(new URL('../src/utils/arsInvoicePdf.ts',import.meta.url),'utf8');
  const db=readFileSync(new URL('../backend/db.ts',import.meta.url),'utf8');
  const types=readFileSync(new URL('../src/types.ts',import.meta.url),'utf8');
  assert.match(types,/invoiceDiscountMode\?: 'amount' \| 'percent'/);
  assert.match(types,/invoiceDiscountPercent\?: number/);
  assert.match(pos,/wholesaleMeta: \{/);
  assert.match(pos,/invoiceDiscountMode: discountMode/);
  assert.match(pos,/invoiceDiscountPercent: discountMode === 'percent'/);
  assert.match(db,/wholesale_meta JSONB/);
  assert.match(db,/let savedWholesaleMeta=tx\.wholesaleMeta/);
  assert.match(db,/savedWholesaleMeta=\{\.\.\.tx\.wholesaleMeta,checkoutPaymentSummary:/);
  assert.match(db,/savedWholesaleMeta \? JSON\.stringify\(savedWholesaleMeta\) : null/);
  assert.match(db,/wholesaleMeta: row\.wholesale_meta \|\| undefined/);
  assert.match(pdf,/tx\.wholesaleMeta\?\.invoiceDiscountMode === 'percent'/);
  assert.match(pdf,/Discount \(Fixed\)/);
  assert.match(pdf,/invoiceDiscountPercent/);
});
test('server verifies percent discount label corresponds with authoritative line subtotal',()=>{
  assert.match(server,/if \(mode === 'percent'\)/);
  assert.match(server,/Invoice discount percentage must be between 0 and 100/);
  assert.match(server,/Invoice percentage discount does not match the discounted amount/);
});
test('desktop product workspace is larger than compact invoice panel and supports four product columns',()=>{
  assert.match(pos,/wholesaleLayout\?'lg:col-span-4':'lg:col-span-7'/);
  assert.match(pos,/wholesaleLayout \? 'lg:col-span-8' : 'lg:col-span-5'/);
  assert.match(pos,/lg:col-span-5/);
  assert.match(pos,/lg:col-span-12/);
  assert.match(pos,/sm:grid-cols-3 2xl:grid-cols-4/);
});

// Preserve the original cap and percent-conversion behavior as executable
// assertions, rather than requiring the superseded floating-point expression.
test('fixed and percentage invoice discounts conserve cents and cannot exceed subtotal',()=>{
 for(let cents=0;cents<=200;cents++)for(const basis of [0,1,250,3333,5000,9999,10000]){
  const subtotal=cents/100;
  const expected=Number((BigInt(cents)*BigInt(basis)+5000n)/10000n)/100;
  assert.equal(moneyPercent(subtotal,basis/100),expected);
  assert.equal(appliedInvoiceDiscount(subtotal,expected),expected);
  assert.equal(appliedInvoiceDiscount(subtotal,subtotal+1),subtotal);
  assert.equal(appliedInvoiceDiscount(subtotal,-1),0);
  const result=invoiceTotals(subtotal,0,expected);
  assert.equal(Math.round(result.total*100),cents-Math.round(expected*100));
 }
});
