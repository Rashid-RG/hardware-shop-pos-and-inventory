import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const customer = readFileSync(new URL('../src/components/CustomerEmployeeView.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('customers have dedicated full-height file separate from staff', () => {
  assert.match(app, /activeTab === 'customers' \|\| activeTab === 'staff'/);
  assert.match(app, /transactions=\{transactions\}/);
  assert.match(customer, /id="ars-customer-workspace"/);
  assert.match(customer, /aria-label="Customer details and full history"/);
  assert.match(customer, /openCustomerFile\(c\.id\)/);
  assert.match(customer, /setSelectedCustomerId\(null\)/);
});

test('directory filters include customer name id contact and address and show all matches', () => {
  assert.match(customer, /\[c\.name, c\.id, c\.phone, c\.email, c\.address\]/);
  assert.match(customer, /balanceFilter === 'owing'/);
  assert.match(customer, /filteredCustomers\.slice\(0, visibleCount\)/);
  assert.match(customer, /filteredCustomers\.length > visibleCount/);
  assert.match(customer, /Show 12 more customer shops/);
  assert.match(customer, /setSearchTerm\(e\.target\.value\); setVisibleCount\(12\)/);
});

test('customer detail renders all scoped invoice and credit repayment records', () => {
  assert.match(customer, /tx\.customerId === selectedCustomer\.id && matchesShop\(tx\.shopId\)/);
  assert.match(customer, /payment\.customerId === selectedCustomer\.id && matchesShop\(payment\.shopId\)/);
  assert.match(customer, /selectedInvoices\.map/);
  assert.match(customer, /selectedPayments\.map/);
  assert.match(customer, /historyRows\.map/);
  assert.doesNotMatch(customer.split('const historyRows =')[1].split('const openCustomerFile')[0], /\.slice\(0, 3\)/);
});

test('history filters by text, record type and date with reset action', () => {
  for (const id of ['customer-history-search', 'customer-history-type', 'customer-history-from', 'customer-history-to']) {
    assert.ok(customer.includes('id="' + id + '"'));
  }
  assert.match(customer, /setCustomerHistoryType\('all'\)/);
});

test('full customer file lets staff open invoice items and price breakdown', () => {
  assert.match(customer, /setSelectedInvoiceId\(row\.id\)/);
  assert.match(customer, /Selected customer invoice details/);
  assert.match(customer, /<SavedInvoice tx=\{selectedInvoice\}/);
  const invoice=readFileSync(new URL('../src/components/SavedInvoice.tsx',import.meta.url),'utf8');
  for(const value of ['tx.items.map','item.invoiceDescription','tx.discountAmount','tx.tax','tx.total']){
    assert.ok(invoice.includes(value),value);
  }
});

test('customer contact editing is a dedicated manager-only modal', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const db = readFileSync(new URL('../backend/db.ts', import.meta.url), 'utf8');
  assert.match(server, /app\.put\('\/api\/customers\/:id\/profile', requireRole\(\['Super Admin', 'Store Manager'\]\)/);
  assert.match(server, /updateCustomerContact\(customer\.id, activeShopId, details/);
  assert.match(db, /UPDATE customers SET name=\$1, phone=\$2, email=\$3, address=\$4/);
  assert.match(customer, /aria-label="Edit customer shop details"/);
  assert.match(customer, /onUpdateCustomer\(editingCustomer\.id/);
});

test('customer directory and customer file export complete filtered results', () => {
  const engine = readFileSync(new URL('../src/utils/businessReport.ts', import.meta.url), 'utf8');
  const menu = readFileSync(new URL('../src/components/ReportExportMenu.tsx', import.meta.url), 'utf8');
  assert.match(customer, /rows:filteredCustomers\.map/);
  assert.match(customer, /rows:historyRows\.map/);
  assert.match(customer, /report=\{customerDirectoryReport\}/);
  assert.match(customer, /report=\{customerStatementReport\}/);
  assert.match(menu, /saveReportCsv\(data,\s*settings\)/);
  assert.ok(engine.includes('...report.rows'));
  assert.ok(engine.includes('[=+@-]'));
  assert.ok(engine.includes('.replace(/"/g,\'""\')'));
});


test('customer and staff registration use the shared compact editor with visible actions and pending close protection',()=>{
  for(const [kind,handler] of [['Cust','Customer'],['Emp','Employee']]){
    const start=customer.indexOf('<EditorDialogFrame compact title=',customer.indexOf(kind==='Cust'?'id="customer-modal-backdrop"':'id="employee-modal-backdrop"'));
    const end=customer.indexOf('</EditorDialogFrame>',start);
    assert.ok(start>0&&end>start);
    const form=customer.slice(start,end);
    assert.ok(form.includes('busy={is'+kind+'Submitting}'));
    assert.ok(form.includes('onSubmit={handleSubmit'+handler+'}'));
    assert.match(form,/min-h-0 flex-1 overflow-y-auto/);
    assert.match(form,/shrink-0 border-t/);
    assert.equal(form.split('disabled={is'+kind+'Submitting}').length-1,2);
  }
  assert.match(customer,/<option value="Cashier">Sales Representative<\/option>/);
});

test('successful registration reveals matching records without changing the save payload',()=>{
  assert.match(customer,/await onAddCustomer\(\{[\s\S]*?loyaltyBalance: custBalance,[\s\S]*?\}\);[\s\S]*?setSearchTerm\(custName\.trim\(\)\);setBalanceFilter\('all'\);setVisibleCount\(12\);/);
  assert.match(customer,/await onAddEmployee\(\{[\s\S]*?role: empRole,[\s\S]*?\}\);[\s\S]*?setSearchTerm\(empName\.trim\(\)\);setVisibleCount\(12\);/);
});

test('credit controls match existing role restrictions and never replace an untouched limit with zero',()=>{
  const save=customer.slice(customer.indexOf('const handleSaveCreditLimit'),customer.indexOf('const collectionPayments='));
  assert.match(save,/if\(!canOnboard\|\|!customer\|\|customer\.id==='cust-walkin'\)return/);
  assert.match(save,/creditEdit\[customerId\] \?\? String\(Number\(customer\.creditLimit \|\| 0\)\)/);
  assert.match(save,/!raw\.trim\(\) \|\| !Number\.isFinite\(value\)/);
  assert.match(save,/if\(value===Number\(customer\.creditLimit\|\|0\)\)return/);
  assert.match(save,/await onSetCreditLimit\(customerId, value\)/);
  const card=customer.slice(customer.indexOf('Credit actions &amp; recent payments'),customer.indexOf('Open customer file'));
  assert.match(card,/\{canOnboard&&<div/);
  assert.match(card,/\{\(canOnboard\|\|representativeCollection\)&&<div/);
  assert.match(card,/No recorded credit payments/);
  assert.match(customer,/payment\.customerId === customerId && payment\.shopId === customers\.find/);
});


test('customer details use the reusable responsive side panel without changing record access or closing on backdrop clicks',()=>{
  const frame=readFileSync(new URL('../src/components/SidePanelFrame.tsx',import.meta.url),'utf8');
  assert.match(frame,/fixed inset-0 z-\[100\] flex justify-end/);
  assert.match(frame,/role="dialog" aria-modal="true" aria-label=\{label\}/);
  assert.match(frame,/md:w-\[min\(88vw,72rem\)\]/);
  assert.match(frame,/aria-pressed=\{expanded\}/);
  assert.match(frame,/onClick=\{\(\)=>\{setExpanded\(v=>!v\);onResizePanel\?\.\(\);\}\}/);
  assert.match(customer,/onResizePanel=\{\(\)=>\{if\(fileScroll.current\)fileScroll.current.scrollTop=0;/);
  assert.doesNotMatch(customer,/max-h-\[48dvh\]/);
  assert.doesNotMatch(frame,/onClose|onClick=\{.*(?:discard|delete|save)/);
  const start=customer.indexOf('<SidePanelFrame id="ars-customer-workspace"');
  const end=customer.indexOf('</SidePanelFrame>',start);
  assert.ok(start>=0&&end>start);
  const panel=customer.slice(start,end);
  assert.match(panel,/aria-label="Customer details and full history"/);
  assert.match(panel,/setSelectedCustomerId\(null\)/);
  assert.match(panel,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(panel,/CustomerLedgerPanel customer=\{selectedCustomer\}/);
  assert.match(panel,/historyRows\.map/);
  assert.match(panel,/<SavedInvoice tx=\{selectedInvoice\}/);
  assert.match(panel,/MixedInvoiceRefundPanel/);
  assert.match(panel,/report=\{customerStatementReport\}/);
  assert.match(panel,/canOnboard && selectedCustomer\.id !== 'cust-walkin'/);
});

test('recent activity is independent of history filters and verification belongs to email',()=>{
  const panel=customer.split('<SidePanelFrame id="ars-customer-workspace"')[1].split('</SidePanelFrame>')[0];
  assert.match(panel,/Email<\/p>[^]*?emailBadge\(selectedCustomer\)[^]*?selectedCustomer\.email/);
  assert.match(panel,/profileUsage===null[^]*?Math\.min\(profileUsage,100\)/);
  assert.match(panel,/aria-label="Recent customer activity"[^]*?activityRows\.slice\(0,5\)/);
  assert.match(customer,/const historyRows = activityRows\.filter/);
  assert.doesNotMatch(customer,/historyRows\.slice\(/);
  assert.match(panel,/historyRows\.map/);
});
