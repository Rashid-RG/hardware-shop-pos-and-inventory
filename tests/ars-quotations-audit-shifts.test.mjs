import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server=readFileSync(new URL('../server.ts',import.meta.url),'utf8');
const db=readFileSync(new URL('../backend/db.ts',import.meta.url),'utf8');
const quotes=server.split("app.post('/api/quotations'")[1]?.split('// ── Cash Shift Routes')[0]||'';
const shift=server.split("app.post('/api/shifts/open'")[1]?.split('// ── Reports Route')[0]||'';
const prints=server.split("app.post('/api/transactions/:id/print'")[1]?.split("app.get('/api/transactions/:id/print-logs'")[0]||'';
const shares=server.split("app.post('/api/transactions/:id/share/email'")[1]?.split("app.get('/api/invoice-print-audit'")[0]||'';
const checkout=db.split('export const checkoutTransaction = ')[1]?.split('export const refundTransaction = ')[0]||'';

test('quotation creation and status updates never rewrite other tables',()=>{
  assert.match(quotes,/INSERT INTO quotations/);
  assert.match(quotes,/UPDATE quotations SET status/);
  assert.match(quotes,/DELETE FROM quotations WHERE/);
  assert.doesNotMatch(quotes,/await saveDb\(\)/);
});
test('quote conversion locks accepted quote and commits conversion with checkout stock changes',()=>{
  assert.match(quotes,/await checkoutTransaction\(tx,auth\.role,activeShopName,q\.id,financialPayment,request,creditTerms,undefined,undefined,undefined,undefined,saleNotifications\(\(client,invoice\)=>enqueueInvoiceOwnerEmail\(client,invoice,activeShopName\)\)\)/);
  assert.match(checkout,/FROM quotations WHERE id=\$1 AND shop_id=\$2 FOR UPDATE/);
  assert.match(checkout,/valid_until < \(NOW\(\) AT TIME ZONE 'Asia\/Colombo'\)::date AS is_expired/);
  assert.match(checkout,/saved\.status!=='Accepted'/);
  assert.match(checkout,/UPDATE quotations SET status='Converted'/);
  assert.match(checkout,/await client\.query\('COMMIT'\)/);
  assert.match(checkout,/await client\.query\('ROLLBACK'\)/);
});
test('quotation conversion refuses variants until explicit variant mapping exists',()=>{
  assert.match(quotes,/product\.variants\?\.length/);
  assert.match(quotes,/Select a registered wholesale customer shop/);
});
test('cash drawer shifts use scoped SQL and transaction-level locks',()=>{
  assert.match(shift,/pg_advisory_xact_lock/);
  assert.match(shift,/INSERT INTO cash_shifts/);
  assert.match(shift,/UPDATE cash_shifts SET/);
  assert.match(shift,/shiftCash\(client,activeShopId,shift.opened_at/);
  const helper=readFileSync(new URL('../backend/shiftCash.ts',import.meta.url),'utf8');
  assert.match(helper,/FROM sales_transactions/);
  assert.match(helper,/FROM ars_financial_movements/);
  assert.match(helper,/a.kind='Office Cash'/);
  assert.match(shift,/WHERE id=\$1 AND shop_id=\$2 FOR UPDATE/);
  assert.doesNotMatch(shift,/await saveDb\(\)/);
});
test('invoice print logs use row lock to serialize print sequence',()=>{
  assert.match(prints,/SELECT invoice_number FROM sales_transactions WHERE id=\$1 AND shop_id=\$2 FOR UPDATE/);
  assert.match(prints,/MAX\(print_sequence\)/);
  assert.match(prints,/INSERT INTO invoice_print_logs/);
  assert.match(prints,/INSERT INTO activity_logs/);
  assert.doesNotMatch(prints,/await saveDb\(\)/);
});
test('email and WhatsApp share audit no longer rewrite business data',()=>{
  assert.match(shares,/recordInvoiceShareAudit/);
  assert.doesNotMatch(shares,/await saveDb\(\)/);
});

test('quotation tiers require manager authorization and locked saved quote and current rate checks',()=>{
 assert.match(quotes,/sellingTierRate\(unit,raw.priceTier\)!==unitPrice/);
 assert.match(quotes,/sellingTierRate\(unit,line.priceTier\)!==line.sellingPrice/);
 assert.match(checkout,/\(row.priceTier\?\?null\)!==\(tx.items\[i\].quotationPriceTier\?\?null\)/);
 assert.match(checkout,/!quotationId\|\|item.priceOverride\|\|!unit/);
 assert.match(checkout,/quoteTierPrice=sellingTierRate\(unit,item.quotationPriceTier\)/);
 assert.match(checkout,/quoteTierPrice!==item.sellingPrice/);
 assert.match(checkout,/'Quotation Price Tier'/);
 const ui=readFileSync(new URL('../src/components/QuotationView.tsx',import.meta.url),'utf8');
 assert.match(ui,/Add selected units/);
 assert.match(ui,/Quotations do not reserve stock/);
 assert.match(ui,/Confirm full payment has been received/);
 assert.doesNotMatch(ui,/\bconfirm\(/);
});

test('quotation unit selection must finish before saving and single-unit products remain supported',()=>{
 const ui=readFileSync(new URL('../src/components/QuotationView.tsx',import.meta.url),'utf8');
 assert.match(ui,/if \(unitProduct\) return notify.warning/);
 assert.match(ui,/appendLines\(product,\[\{quantity:1\}\]\)/);
 assert.match(ui,/quoteRate\(product,quoteMode,canSelectPriceTier,id\)/);
 assert.match(quotes,/catalogRate\(product,raw.priceTier\?\?'retail'\)!==unitPrice/);
 assert.match(quotes,/catalogRate\(product,line.priceTier\)!==line.sellingPrice/);
});

test('quotation conversion explicitly posts matching funds or agreed credit terms with manager authorization',()=>{
 assert.match(server,/app.post\('\/api\/quotations\/:id\/convert',requireRole\(\['Super Admin','Store Manager'\]\)/);
 assert.match(quotes,/req.body\?\.paymentConfirmed!==true/);
 assert.match(quotes,/financialPayment=\{destinationAccountId,recordedBy:scope.recordedBy,effectiveDate:day\}/);
 assert.match(quotes,/creditTerms=\{dueDate:terms.dueDate,evidence:terms.evidence.trim\(\),recordedBy:request.actor\}/);
 assert.match(quotes,/id:'tx-quote-'\+createHash/);
 assert.match(checkout,/Agreed credit terms required for quotation conversion/);
 assert.match(checkout,/Confirmed receiving account required for quotation conversion/);
 assert.match(checkout,/saved.discount_amount/);
 assert.match(checkout,/'Invoice Payment'/);
 assert.match(checkout,/INSERT INTO ars_invoice_due_dates/);
});
