import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const people=readFileSync(new URL('../src/components/CustomerEmployeeView.tsx',import.meta.url),'utf8');
const frame=readFileSync(new URL('../src/components/EditorDialogFrame.tsx',import.meta.url),'utf8');
const shipments=readFileSync(new URL('../src/components/ImportShipmentView.tsx',import.meta.url),'utf8');

test('ARS buyer directory keeps credit limits and balances visible but hides secondary credit actions',()=>{
  assert.match(people,/Credit Limit/);
  assert.match(people,/Outstanding balance/);
  assert.match(people,/<details className="mt-2 rounded-lg border border-slate-100 bg-slate-50\/80 p-2 space-y-2">/);
  assert.match(people,/Credit actions &amp; recent payments/);
  assert.match(people,/Record Payment/);
});
test('customer and representative registration stays within the visible laptop viewport',()=>{
  assert.match(frame,/max-h-\[92dvh\] flex flex-col overflow-hidden/);
  assert.match(people,/<EditorDialogFrame compact title="Register wholesale customer shop"/);
  assert.match(people,/<EditorDialogFrame compact title="Register staff member"/);
  assert.match(people,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(people,/Add Customer Shop/);
  assert.match(people,/Add Sales Representative/);
  assert.match(people,/<option value="Cashier">Sales Representative<\/option>/);
  assert.match(people,/id="btn-emp-onboard-submit"/);
});
test('warehouse shipment listings remain searchable and progressively render without hiding receiving',()=>{
  assert.match(shipments,/const visibleRows=rows\.filter/);
  assert.match(shipments,/const displayedRows=hasActiveFilters\|\|showAll\?visibleRows:visibleRows\.slice\(0,12\)/);
  assert.match(shipments,/Search shipments or purchase orders/);
  assert.match(shipments,/Show fewer shipments/);
  assert.match(shipments,/Receive quantities/);
  assert.match(shipments,/PartialReceiptPanel/);
});
test('shipment creation is collapsed until selected to avoid dominating the whole page',()=>{
  assert.match(shipments,/\[registerOpen,setRegisterOpen\]=useState\(false\)/);
  assert.match(shipments,/registerOpen&&\['Super Admin','Store Manager'\]\.includes\(currentRole\)&&createPortal/);
  assert.match(shipments,/<EditorDialogFrame title="Register incoming shipment"/);
  assert.match(frame,/max-h-\[92dvh\]/);
  assert.match(shipments,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(shipments,/shrink-0 flex justify-end gap-2 border-t/);
  assert.match(shipments,/busy=\{saving\}/);
  assert.match(shipments,/1\. Purchase order and shipment details/);
  assert.match(shipments,/2\. Currency and import charges/);
  assert.match(shipments,/3\. Review shipment and estimated landed cost/);
  assert.match(shipments,/<form id="shipment-register-form" onSubmit=\{add\}/);
  assert.match(shipments,/type="submit" form="shipment-register-form"/);
  assert.match(shipments,/Registering a shipment does not add stock or pay suppliers/);
});


test('shipment wizard preserves the original registration payload and requires review before submission',()=>{
  const wizard=readFileSync(new URL('../src/components/WizardNavigation.tsx',import.meta.url),'utf8');
  assert.match(wizard,/aria-current=\{index===step\?'step':undefined\}/);
  assert.match(wizard,/disabled=\{busy\|\|nextDisabled\}/);
  assert.match(wizard,/if\(!busy&&!nextDisabled&&step<lastStep\)onNext\(\)/);
  assert.match(shipments,/<WizardProgress steps=\{\["Shipment details","Import charges","Review & register"\]\}/);
  for(let i=0;i<3;i++)assert.ok(shipments.includes('data-shipment-step="'+i+'" hidden={shipmentStep!=='+i+'}'));
  assert.match(shipments,/if\(registrationLock\.current\|\|loading\|\|shipmentStep!==2\)return;if\(registrationIssue\)/);
  assert.match(shipments,/if\(saving\|\|loading\|\|shipmentStepIssue\)return/);
  assert.match(shipments,/\{shipmentStep===2&&<button type="submit" form="shipment-register-form" disabled=\{saving\|\|loading\|\|!!registrationIssue\}/);
  assert.match(shipments,/JSON\.stringify\(\{\.\.\.form,shipmentReference:form\.shipmentReference\.trim\(\),containerNumber:form\.containerNumber\.trim\(\)\}\)/);
  assert.match(shipments,/form\.currency==='LKR'&&rate!==1/);
  assert.match(shipments,/Number\(selectedOrder\.total\)\+totalCharges/);
  assert.match(shipments,/Registration|Registering a shipment does not add stock or pay suppliers/);
});
