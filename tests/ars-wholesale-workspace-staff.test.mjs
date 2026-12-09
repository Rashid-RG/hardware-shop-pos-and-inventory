import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pos = readFileSync(new URL('../src/components/POSView.tsx', import.meta.url), 'utf8');
const inventory = readFileSync(new URL('../src/components/InventoryView.tsx', import.meta.url), 'utf8');

test('wholesale billing starts without silently assigning the first customer', () => {
  const selected = pos.split('const [selectedCustomer, setSelectedCustomer]')[1]?.split('const [billingCustomerName')[0] || '';
  assert.match(selected, /id: ''/);
  assert.doesNotMatch(selected, /customers\.find/);
  assert.match(pos, /id="pos-open-customer"/);
  assert.match(pos, /id="pos-setup-confirm"/);
});

test('billing shop selector finds all records by name id phone email or address', () => {
  assert.match(pos, /\[c\.name, c\.id, c\.phone, c\.email, c\.address\]/);
  assert.match(pos, /availableWholesaleCustomers\.map/);
  assert.doesNotMatch(pos, /availableWholesaleCustomers\.slice/);
});

test('unrequested AI selling suggestions do not clutter invoice screen', () => {
  assert.doesNotMatch(pos, /ai-smart-suggest-section|predict-complementary|Partner AI Companion Sales Matches/);
  assert.doesNotMatch(pos, /aiCrossSells|setIsLoadingCross/);
});

test('filtered stock searches retain all matching products and movements through progressive display and full exports', () => {
  assert.match(inventory, /matchingProducts\.slice\(0,productLimit\)\.map/);
  assert.match(inventory, /filteredLogs\.slice\(0,logLimit\)\.map/);
  assert.match(inventory, /matchingProducts.length>productLimit/);
  assert.match(inventory, /filteredLogs.length>logLimit/);
  assert.match(inventory, /setProductLimit\(v=>v\+12\)/);
  assert.match(inventory, /setLogLimit\(v=>v\+25\)/);
  assert.match(inventory, /logDateFrom/);
  assert.match(inventory, /logDateTo/);
  assert.match(inventory, /report=\{ledgerReport\}/);
  assert.match(inventory, /report=\{stockReport\}/);
  assert.match(inventory, /rows:filteredLogs\.map/);
  assert.match(inventory, /rows:matchingProducts\.map/);
});

test('stock history can open in its own full-height workspace without losing filters', () => {
  assert.match(inventory, /id="ars-stock-ledger-workspace"/);
  assert.match(inventory, /aria-label="Full stock movement history"/);
  assert.match(inventory, /setIsLedgerFocused\(true\)/);
  assert.match(inventory, /max-h-\[58dvh\] overflow-auto/);
  assert.match(inventory, /id="ars-stock-ledger-focus-toggle"/);
  assert.match(inventory, /aria-pressed=\{isLedgerFocused\} onClick=\{\(\)=>setIsLedgerFocused\(true\)\}/);
  assert.match(inventory, />Movement history<\/button>/);
  assert.match(inventory, /isLedgerFocused&&createPortal/);
  assert.match(inventory, /<SidePanelFrame id="ars-stock-ledger-workspace"/);
  assert.match(inventory, /id="ars-stock-ledger-focus-toggle" onClick=\{\(\) => setIsLedgerFocused\(false\)\}/);
  assert.match(inventory, /Close stock history/);
});
