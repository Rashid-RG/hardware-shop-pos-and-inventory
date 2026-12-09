import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/components/SupplierPurchaseView.tsx',import.meta.url),'utf8');
test('supplier registration protects every draft field and uses the existing native save path',()=>{
 assert.match(source,/supplierDirty=!!\(supName\|\|supCompany\|\|supPhone\|\|supEmail\|\|supAddress\|\|supTax\)/);
 assert.match(source,/if\(supplierDirty\)\{setSupplierExit\(true\);return;\}/);
 assert.match(source,/if\(choice==='discard'\)\{discardSupplierEditor\(\);return;\}/);
 assert.match(source,/if\(choice==='stay'\|\|supplierSaveLock.current\|\|isSupSubmitting\)return/);
 assert.match(source,/event.preventDefault\(\);requestSupplierClose\(\)/);
 assert.match(source,/form.requestSubmit\(\)/);
 assert.match(source,/if\(isSupSubmitting\|\|supplierSaveLock.current\|\|supplierExit\|\|!canModify\)return/);
 assert.match(source,/supplierSaveLock.current=true;\s*setIsSupSubmitting\(true\);\s*try/);
 assert.match(source,/finally \{\s*supplierSaveLock.current=false;\s*setIsSupSubmitting\(false\)/);
 const form=source.slice(source.indexOf('id="ars-supplier-editor"'),source.indexOf('</EditorDialogFrame>',source.indexOf('id="ars-supplier-editor"')));
 assert.match(form,/onClick=\{requestSupplierClose\}/);
 assert.match(form,/<fieldset disabled=\{isSupSubmitting\}/);
 assert.match(form,/Unsaved changes/);
 assert.doesNotMatch(form,/\bnoValidate\b|formNoValidate/);
 for(const id of ['name','company','phone','email','tax','address'])assert.ok(form.includes('htmlFor="input-sup-'+id+'"'));
});
test('supplier profile only displays exact supplier and shop records and labels estimated order gap',()=>{
 assert.match(source,/s.id===supplierDetailId&&\(!financialShopId\|\|s.shopId===financialShopId\)/);
 assert.match(source,/purchaseOrders.filter\(p=>p.supplierId===supplierDetail.id&&p.shopId===supplierDetail.shopId\)/);
 assert.match(source,/supplierPayments.filter\(p=>p.supplierId===supplierDetail.id&&p.shopId===supplierDetail.shopId\)/);
 assert.match(source,/detailOrders.filter\(p=>p.status!=='Cancelled'\)/);
 assert.match(source,/detailOrders.slice\(0,5\)/);
 assert.match(source,/detailPayments.slice\(0,5\)/);
 const profile=source.slice(source.indexOf('{supplierDetail&&!supplierContact&&createPortal('),source.indexOf('{supplierExit&&'));
 assert.match(profile,/not a reconciled payable balance/);
 assert.match(profile,/Read-only overview/);
 assert.doesNotMatch(profile,/onAddSupplierPayment|onCreatePO|onReceivePO|fetch\(/);
});
test('supplier registration does not submit account or purchasing changes',()=>{
 const payload=source.slice(source.indexOf('await onAddSupplier({'),source.indexOf("notify.success('Supplier registered"));
 for(const field of ['name: supName','companyName: supCompany','phone: supPhone','email: supEmail','address: supAddress','taxNumber: supTax'])assert.ok(payload.includes(field));
 assert.doesNotMatch(payload,/payment|balance|credit|purchaseOrder/i);
 assert.match(source,/await onAddSupplierPayment\(request\)/);
});
