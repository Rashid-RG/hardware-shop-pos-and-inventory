import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const frame=readFileSync(new URL('../src/components/EditorDialogFrame.tsx',import.meta.url),'utf8');
const customers=readFileSync(new URL('../src/components/CustomerEmployeeView.tsx',import.meta.url),'utf8');
const shipments=readFileSync(new URL('../src/components/ImportShipmentView.tsx',import.meta.url),'utf8');
const settings=readFileSync(new URL('../src/components/AccountingSettingsView.tsx',import.meta.url),'utf8');

test('ARS customer cards keep credit balances visible but disclose secondary actions',()=>{
  assert.match(customers,/Credit Limit/);
  assert.match(customers,/Outstanding balance<\/p>/);
  assert.match(customers,/formatMoney\(Number\(c.creditBalance \|\| 0\)\)/);
  assert.match(customers,/Credit actions &amp; recent payments/);
  assert.match(customers,/<details className="mt-2 rounded-lg/);
  assert.match(customers,/Record Payment/);
});
test('customer and rep registration dialogs stay within laptop viewport',()=>{
  assert.match(frame,/max-h-\[92dvh\] flex flex-col overflow-hidden/);
  assert.match(frame,/role="dialog" aria-modal="true" aria-labelledby=\{titleId\}/);
  assert.match(customers,/Add Customer Shop/);
  assert.match(customers,/Add Sales Representative/);
  for(const [title,id] of [['Register wholesale customer shop','ars-add-customer-editor'],['Register staff member','ars-staff-editor']]){
    const start=customers.indexOf('<EditorDialogFrame compact title="'+title+'"');
    const end=customers.indexOf('</EditorDialogFrame>',start);
    assert.ok(start>=0&&end>start,title);
    const editor=customers.slice(start,end);
    assert.ok(editor.includes('id="'+id+'"'));
    assert.match(editor,/min-h-0 flex flex-1 flex-col/);
    assert.match(editor,/min-h-0 flex-1 overflow-y-auto overscroll-contain/);
    assert.match(editor,/shrink-0 border-t/);
    assert.match(editor,/type="submit"/);
  }
});
test('warehouse receiving remains searchable and history progressively renders',()=>{
  assert.match(shipments,/const visibleRows=rows\.filter/);
  assert.match(shipments,/const displayedRows=hasActiveFilters\|\|showAll\?visibleRows:visibleRows\.slice\(0,12\)/);
  assert.match(shipments,/Search shipments or purchase orders/);
  assert.match(shipments,/Receive quantities/);
  assert.match(shipments,/PartialReceiptPanel/);
});
test('shipment creation is optional and collapsed by default',()=>{
  assert.match(shipments,/\[registerOpen,setRegisterOpen\]=useState\(false\)/);
  assert.match(shipments,/registerOpen&&\['Super Admin','Store Manager'\]\.includes\(currentRole\)&&createPortal/);
  assert.match(shipments,/<EditorDialogFrame title="Register incoming shipment"/);
  assert.match(frame,/max-h-\[92dvh\] flex flex-col overflow-hidden/);
  assert.match(shipments,/min-h-0 flex-1 overflow-y-auto p-4/);
  assert.match(shipments,/shrink-0 flex justify-end gap-2 border-t/);
  assert.match(shipments,/shipmentStep===2&&<button type="submit"/);
  assert.match(shipments,/<form id="shipment-register-form" onSubmit=\{add\}/);
  assert.match(shipments,/type="submit" form="shipment-register-form"/);
  assert.match(shipments,/Registering a shipment does not add stock or pay suppliers/);
});
test('ARS company settings use two columns and hide infrequent legal fields',()=>{
  const panel=settings.split('RENDER TAB 2: STORE SETTINGS PANEL')[1]?.split('FIXED LOG OVERHEAD EXPENSE DRAWER MODAL')[0]||'';
  assert.match(panel,/max-w-6xl/);
  assert.match(panel,/lg:grid-cols-2/);
  assert.match(panel,/<section hidden=\{settingsWorkspace!=='legal'\}/);
  assert.match(panel,/setSettingsWorkspace\(id\)/);
  assert.match(panel,/Legal registration, support contacts and additional invoice details/);
  assert.match(panel,/sticky bottom-0/);
  assert.match(panel,/id="btn-save-settings"/);
});

test('long customer and representative directories progressively render twelve cards and search resets the page',()=>{
  assert.match(customers,/filteredCustomers\.slice\(0, visibleCount\)/);
  assert.match(customers,/filteredEmployees\.slice\(0, visibleCount\)/);
  assert.match(customers,/Show 12 more customer shops/);
  assert.match(customers,/Show 12 more staff members/);
  assert.match(customers,/setVisibleCount\(12\)/);
});
