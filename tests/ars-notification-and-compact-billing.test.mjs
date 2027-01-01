import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const center=read('src/components/NotificationCenter.tsx');
const bus=read('src/utils/notifications.ts');
const app=read('src/App.tsx');
test('ARS central notifications are accessible, nonblocking and dismissible',()=>{
  assert.match(center,/pointer-events-none fixed right-3 top-3/);
  assert.match(center,/role=\{notice.level === 'error' \? 'alert' : 'status'\}/);
  assert.match(center,/setNotices\(current => current.filter\(item => item.id !== notice.id\)\)/);
  assert.match(center,/notice.level !== 'error'/);
  assert.match(bus,/subscribeNotifications/);
  assert.match(bus,/notify.success/);
  assert.match(bus,/notify.error/);
  assert.match(app,/<NotificationCenter \/>/);
});
test('primary ARS workflows use shared notifications instead of blocking alert',()=>{
  for(const path of ['POSView','CustomerEmployeeView','InventoryView','SupplierPurchaseView','ProductManagementView','QuotationView','CashDrawerView','AccountingSettingsView']){
    const source=read('src/components/'+path+'.tsx');
    assert.match(source,/import \{ notify \} from '\.\.\/utils\/notifications';/);
    assert.doesNotMatch(source,/\balert\(/);
  }
});
test('ARS checkout emphasizes workflow steps and real saved-invoice success',()=>{
  const source=read('src/components/POSView.tsx');
  assert.match(source,/1 · Customer shop/);
  assert.match(source,/2 · Sales Representative/);
  assert.match(source,/Save & print/);
  assert.match(source,/id="pos-save-only-trigger"/);
  assert.match(source,/id="pos-pay-trigger"/);
  assert.match(source,/notify.success\(`Invoice \$\{completedTx.invoiceNumber\} saved/);
});

test('stock conversion, activation and archive require branded explicit confirmation',()=>{
 const source=read('src/components/ProductManagementView.tsx');
 const dialog=read('src/components/ConfirmationDialog.tsx');
 assert.doesNotMatch(source,/window\.confirm\(/);
 assert.match(source,/if\(!await confirmation\.ask\(\{title:'Confirm stock conversion'/);
 assert.match(source,/if\(!await confirmation\.ask\(\{title:'Activate shared stock'/);
 assert.match(source,/if \(await confirmation\.ask\(\{title:'Remove product from catalogue'/);
 assert.match(dialog,/dialog\.showModal\(\)/);
 assert.match(dialog,/onCancel=\{event=>\{event\.preventDefault\(\);onDecision\(false\);\}\}/);
 assert.match(dialog,/autoFocus type="button"/);
 assert.match(dialog,/onClick=\{\(\)=>onDecision\(true\)\}/);
 assert.match(dialog,/resolve\?\.\(false\)/);
});

test('product editor keeps original stock snapshots and directs shared pricing to protected workflow',()=>{
 const source=read('src/components/ProductManagementView.tsx'),server=read('server.ts'),db=read('backend/db.ts');
 assert.match(source,/expectedStockQuantity:editingProduct.quantity/);
 assert.match(source,/expectedVariantStock:\(editingProduct.variants\|\|\[\]\).map/);
 assert.match(source,/unitRows\(editingProduct\.sharedStockUnits,costPrice,false\)/);
 assert.match(source,/unitRows\(packaging,packagingProduct\.costPrice,canActivatePackaging\)/);
 assert.match(source,/expected:JSON\.parse\(savedPackaging\),configuration:packaging/);
 assert.match(source,/disabled=\{newProductMultipleUnits\|\|!!editingProduct\?\.sharedStockUnits\}/);
 assert.match(source,/\.\.\.existingSynthetic/);
 assert.match(server,/expectedStockQuantity\?\?current.quantity/);
 assert.match(db,/Product variant stock changed since it was opened/);
 assert.match(db,/Use Edit selling unit prices to change active packaging prices/);
});
