import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/components/CustomerEmployeeView.tsx',import.meta.url),'utf8');
test('customer registration and contact edits use separate dirty checks and explicit close decisions',()=>{
 assert.match(source,/addCustomerDirty=!!\(custName\|\|custPhone\|\|custEmail\|\|custAddress\|\|custBalance!==0\)/);
 assert.match(source,/editCustomerDirty=!!editingCustomer&&\(\['name','phone','email','address'\] as const\).some\(key=>editDetails\[key\]!==editingCustomer\[key\]\)/);
 assert.match(source,/if\(customerEditorBusy\|\|customerExit\)return/);
 assert.match(source,/if\(kind==='add'\?addCustomerDirty:editCustomerDirty\)\{setCustomerExit\(kind\);return;\}/);
 assert.match(source,/if\(!kind\|\|choice==='stay'\|\|customerEditorBusy\)return/);
 assert.match(source,/if\(choice==='discard'\)\{discardCustomerEditor\(kind\);return;\}/);
 assert.match(source,/setIsCustOpen\(false\);setCustName\(''\);setCustPhone\(''\);setCustEmail\(''\);setCustAddress\(''\);setCustBalance\(0\)/);
 assert.match(source,/event.preventDefault\(\);\s*requestCustomerClose\(editingCustomer\?'edit':'add'\)/);
});
test('both customer forms preserve native validation and block repeated saves',()=>{
 for(const [kind,busy,handler] of [['add','isCustSubmitting','handleSubmitCustomer'],['edit','isEditingCustomer','saveCustomerEdit']]){
  const start=source.indexOf('id="ars-'+kind+'-customer-editor"'),end=source.indexOf('</EditorDialogFrame>',start);
  assert.ok(start>=0&&end>start);
  const form=source.slice(start,end);
  assert.ok(form.includes('onSubmit={'+handler+'}'));
  assert.ok(form.includes("requestCustomerClose('"+kind+"')"));
  assert.ok(form.includes('disabled={'+busy+'}'));
  assert.match(form,/<fieldset disabled=\{customerEditorBusy\}/);
  assert.match(form,/Unsaved changes/);
  assert.match(form,/type="submit"/);
  assert.doesNotMatch(form,/\bnoValidate\b|formNoValidate/);
 }
 assert.match(source,/form.requestSubmit\(\)/);
 assert.match(source,/if\(customerSaveLock.current\|\|isEditingCustomer\|\|customerExit\)return/);
 assert.match(source,/if\(customerSaveLock.current\|\|isCustSubmitting\|\|customerExit\)return/);
 assert.equal((source.match(/customerSaveLock.current=true;/g)||[]).length,2);
 assert.equal((source.match(/customerSaveLock.current=false;/g)||[]).length,2);
});
test('contact and registration requests never include credit limit or balance mutations',()=>{
 const edit=source.slice(source.indexOf('await onUpdateCustomer(editingCustomer.id'),source.indexOf('setEditingCustomer(null);',source.indexOf('await onUpdateCustomer(editingCustomer.id')));
 assert.match(edit,/name: editDetails.name.trim\(\)/);
 assert.match(edit,/phone: editDetails.phone.trim\(\)/);
 assert.match(edit,/email: editDetails.email.trim\(\)/);
 assert.match(edit,/address: editDetails.address.trim\(\)/);
 assert.doesNotMatch(edit,/credit|loyalty|payment/i);
 const add=source.slice(source.indexOf('await onAddCustomer({'),source.indexOf("notify.success('Customer shop registered"));
 assert.match(add,/loyaltyBalance: custBalance/);
 assert.doesNotMatch(add,/creditLimit|creditBalance|onAddCreditPayment/);
 assert.match(source,/Loyalty points are not a credit limit or an opening amount owed/);
});
