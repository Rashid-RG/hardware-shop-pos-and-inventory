import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const frame=readFileSync(new URL('../src/components/EditorDialogFrame.tsx',import.meta.url),'utf8');
const purchases=readFileSync(new URL('../src/components/SupplierPurchaseView.tsx',import.meta.url),'utf8');
const inventory=readFileSync(new URL('../src/components/InventoryView.tsx',import.meta.url),'utf8');
const reports=readFileSync(new URL('../src/components/ReportsView.tsx',import.meta.url),'utf8');

test('purchases show searchable purchase orders with hidden line details until requested',()=>{
  assert.match(purchases,/visiblePurchaseOrders\.slice\(0,visiblePurchaseCount\)/);
  assert.match(purchases,/Find purchase orders/);
  assert.match(purchases,/product lines · view PO details/);
  assert.match(purchases,/Show more purchase orders/);
  assert.match(purchases,/Use Warehouse Receiving to record checked quantities/);
});
test('supplier directory is compact with payments accessible and persistent',()=>{
  assert.match(purchases,/filteredSuppliers\.slice\(0,visibleSupplierCount\)/);
  assert.match(purchases,/Show more suppliers/);
  assert.match(purchases,/<summary className="cursor-pointer text-\[10px\] uppercase font-semibold text-slate-500 mb-2">Recent Payments<\/summary>/);
  assert.match(purchases,/Record Payment/);
});
test('PO composer keeps total and save controls in a bounded dialog',()=>{
  assert.match(frame,/max-h-\[92dvh\] flex flex-col overflow-hidden/);
  assert.match(purchases,/<EditorDialogFrame title="Create purchase order"/);
  assert.match(purchases,/shrink-0 bg-white p-4 border-t/);
  assert.match(purchases,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(purchases,/Estimated Order Cost/);
  assert.match(purchases,/id="btn-po-create-submit"/);
});
test('inventory shelf and stock ledger show progressive results',()=>{
  assert.match(inventory,/Find shelf stock product/);
  assert.match(inventory,/matchingProducts\.slice\(0,productLimit\)/);
  assert.match(inventory,/filteredLogs\.slice\(0,logLimit\)/);
  assert.match(inventory,/Show more stock movements/);
  assert.match(inventory,/id="adjust-dialog-backdrop"/);
});
test('sales report and CSV show the saved sales representative, not the operator',()=>{
  assert.match(reports,/<th[^>]*>Sales Representative<\/th>/);
  assert.match(reports,/t\.salesRepName \|\| 'Not recorded'/);
  assert.match(reports,/'Sales Representative','Items','Subtotal \(LKR\)'/);
  assert.match(reports,/t\.salesRepName\s*\|\|\s*'Not recorded'/);
  assert.doesNotMatch(reports,/<th[^>]*>Cashier<\/th>/);
  assert.doesNotMatch(reports,/t\.cashierName/);
});
test('report tables progressively render but CSV still exports the full date range',()=>{
  assert.match(reports,/filteredTx\.slice\(0,visibleRows\)/);
  assert.match(reports,/productSales\.slice\(0,visibleRows\)/);
  assert.match(reports,/filteredExpenses\.slice\(0,visibleRows\)/);
  assert.match(reports,/Show 20 more records/);
  assert.match(reports,/rows:filteredTx\.map/);
  assert.match(reports,/rows:productSales\.map/);
  assert.match(reports,/rows:filteredExpenses\.map/);
  assert.match(reports,/<ReportExportMenu report=\{buildReport\}/);
});


test('purchase order filters apply to every exported record, not only the visible cards',()=>{
  assert.match(purchases,/aria-label="Filter purchase orders by supplier"/);
  assert.match(purchases,/aria-label="Filter purchase orders by status"/);
  assert.match(purchases,/aria-label="Purchase order date from"/);
  assert.match(purchases,/aria-label="Purchase order date to"/);
  assert.match(purchases,/\(!orderSupplier\|\|po.supplierId===orderSupplier\)&&\(deliveryFilter\?awaitingDelivery\(po\):!orderStatus\|\|po.status===orderStatus\)&&inReportPeriod\(po.date,orderFrom,orderTo\)/);
  assert.match(purchases,/rows:visiblePurchaseOrders.map/);
  assert.match(purchases,/visiblePurchaseOrders\.slice\(0,visiblePurchaseCount\)/);
  assert.match(purchases,/setVisiblePurchaseCount\(12\),\[orderSupplier,orderStatus,orderFrom,orderTo,purchaseSearch\]/);
});
test('secondary purchase accounting actions stay available behind disclosure with original guards',()=>{
  const actions=purchases.slice(purchases.indexOf('Accounting &amp; return actions'),purchases.indexOf('{/* receipt trigger */}'));
  assert.match(actions,/canViewReturns&&po.shopId===financialShopId/);
  assert.match(actions,/Ledger reconciliation/);
  assert.match(actions,/Purchase return history/);
  assert.match(actions,/canPostReturn&&\['Received','Partially Received'\]/);
  assert.match(actions,/disabled=\{!!returnSaved\|\|!returnStorageReady\|\|returnBusy\}/);
  assert.match(actions,/Record purchase return/);
  assert.match(purchases,/Retry exact payment/);
});


test('inventory filters and exports use full matching records while display stays bounded',()=>{
  assert.match(inventory,/aria-label="Stock category"/);
  assert.match(inventory,/aria-label="Stock shelf"/);
  assert.match(inventory,/aria-label="Filter movement history by product"/);
  assert.match(inventory,/\(!stockCategory\|\|p.category===stockCategory\)/);
  assert.match(inventory,/\(!ledgerProduct\|\|log.productId===ledgerProduct\)/);
  assert.match(inventory,/rows:matchingProducts.map/);
  assert.match(inventory,/rows:filteredLogs.map/);
  assert.match(inventory,/matchingProducts.slice\(0,productLimit\).map/);
  assert.match(inventory,/filteredLogs.slice\(0,logLimit\).map/);
  assert.doesNotMatch(inventory,/isProductFiltered \? matchingProducts|isLedgerFiltered \? filteredLogs/);
  assert.match(inventory,/p.sharedStockUnits\?\.baseUnit\|\|'Not recorded'/);
  assert.match(inventory,/adjustmentIssue/);
  assert.match(inventory,/Enter an audit reason/);
});
test('product catalogue retains permission guards and resets paging for new filters',()=>{
  const catalogue=readFileSync(new URL('../src/components/ProductManagementView.tsx',import.meta.url),'utf8');
  assert.match(catalogue,/aria-label="Filter catalogue by shelf"/);
  assert.match(catalogue,/aria-label="Filter catalogue by product status"/);
  assert.match(catalogue,/\(!locationFilter\|\|\(p.location\?\.trim\(\)\|\|''\)===locationFilter\)/);
  assert.match(catalogue,/\(!statusFilter\|\|\(p.status\|\|'Active'\)===statusFilter\)/);
  assert.match(catalogue,/\[searchTerm, categoryFilter, stockFilter, pageSize, locationFilter, statusFilter\]/);
  assert.match(catalogue,/canModify && <button id="btn-add-product"/);
  assert.match(catalogue,/canModify && canManageCategories/);
});

test('stock adjustment popup protects active submission and retains stock validation',()=>{
  const start=inventory.indexOf('<EditorDialogFrame compact title="Stock adjustment"');
  const end=inventory.indexOf('</EditorDialogFrame>',start);
  assert.ok(start>=0&&end>start);
  const form=inventory.slice(start,end);
  assert.match(form,/busy=\{isSubmitting\}/);
  assert.match(form,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(form,/shrink-0 border-t/);
  assert.match(form,/disabled=\{isSubmitting\}/);
  assert.match(form,/disabled=\{isSubmitting \|\| !!adjustmentIssue\}/);
  assert.match(inventory,/adjustmentProduct.quantity \+ baseDifference < 0/);
  assert.match(inventory,/!reason.trim\(\) \? 'Enter an audit reason.'/);
});


test('stock history side panel preserves the stock overview, filters and full exports',()=>{
  assert.match(inventory,/\{isLedgerFocused&&createPortal\(/);
  assert.match(inventory,/<SidePanelFrame id="ars-stock-ledger-workspace" aria-label="Full stock movement history">/);
  assert.match(inventory,/aria-label=\{\x60View stock history for \$\{p\.name\}\x60\}/);
  assert.match(inventory,/setLedgerProduct\(p\.id\);setSearchTerm\(''\);setLogTypeFilter\('All'\)/);
  assert.match(inventory,/id="ars-stock-ledger-focus-toggle" onClick=\{\(\) => setIsLedgerFocused\(false\)\}/);
  assert.doesNotMatch(inventory,/isLedgerFocused \? "hidden" : "space-y-2"/);
  assert.match(inventory,/rows:filteredLogs\.map/);
  assert.match(inventory,/report=\{ledgerReport\}/);
});

test('saved invoice details are read-only, shop scoped and use historical line values',()=>{
  assert.match(reports,/t\.shopId===taxConfig\.activeShopId/);
  assert.match(reports,/if\(taxConfig\.activeShopId&&t\.shopId===taxConfig\.activeShopId\)setInvoiceSelection/);
  assert.match(reports,/invoiceSelection\?\.shopId===taxConfig\.activeShopId\?filteredTx\.find/);
  assert.match(reports,/useEffect\(\(\)=>setInvoiceSelection\(null\),\[taxConfig\.activeShopId\]\)/);
  const panel=reports.slice(reports.indexOf('<SidePanelFrame aria-label="Saved sales invoice details"'),reports.indexOf('</SidePanelFrame>'));
  const invoice=readFileSync(new URL('../src/components/SavedInvoice.tsx',import.meta.url),'utf8');
  assert.match(panel,/<SavedInvoice tx=\{selectedInvoice\}/);
  assert.match(invoice,/tx\.items\.map/);
  assert.match(invoice,/savedSaleUnit\(item\)/);
  assert.match(invoice,/amount.format\(item\.sellingPrice\)/);
  assert.match(panel,/amount\(selectedInvoice\.total\)/);
  assert.match(panel,/not the current receivable balance/);
  assert.doesNotMatch(panel,/\bfetch\(|onRefund|onEdit|onPrint|handleCheckout/);
});
