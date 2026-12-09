import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const product = readFileSync(new URL('../src/components/ProductManagementView.tsx', import.meta.url), 'utf8');
const frame = readFileSync(new URL('../src/components/EditorDialogFrame.tsx', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

test('ARS Add Product shows required fields immediately and keeps Save visible', () => {
  assert.match(product, /id="ars-product-editor"/);
  assert.match(frame, /max-h-\[92dvh\] flex flex-col overflow-hidden/);
  assert.match(product, /<EditorDialogFrame/);
  assert.match(frame, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\}/);
  assert.match(frame, /disabled=\{busy\} onClick=\{\(\)=>\{if\(!busy\)onClose\(\);\}\}/);
  assert.match(product, /busy=\{isSubmitting\|\|isUploadingImage\}/);
  assert.match(product, /min-h-0 flex-1 overflow-y-auto/);
  assert.match(product, /id="input-prod-category"/);
  assert.match(product, /id="input-prod-name"/);
  assert.match(product, /id="input-prod-sku"/);
  assert.match(product, /id="input-prod-barcode"/);
  assert.match(product, /id="input-prod-cost"/);
  assert.match(product, /id="input-prod-sell"/);
  assert.match(product, /id="input-prod-qty"/);
  assert.match(product, /id="btn-submit-prod"/);
  assert.doesNotMatch(product, /Enter or select a Category first/);
});
test('simple product creation does not silently override entered price or stock with a dummy variant', () => {
  const open = product.split('const handleOpenAdd = () => {')[1]?.split('// Open form for editing')[0] ?? '';
  assert.match(open, /setVariants\(\[\]\)/);
  assert.doesNotMatch(open, /Default Variant/);
  assert.match(product, /const totalVariantQty = hasVariants/);
  assert.match(product, /costPrice: Number\(primaryVariant\?\.costPrice \?\? costPrice\)/);
  assert.match(server, /const quantity = variants\.length > 0 \? variants\.reduce/);
});
test('basic form uses internal generated scan codes without inventing manufacturer EAN', () => {
  assert.match(product, /'ARS-' \+ crypto\.randomUUID\(\)\.slice/);
  assert.match(product, /setBarcode\(generatedCode\)/);
  assert.match(product, /Barcode \/ Internal Scan Code/);
});
test('advanced product fields remain available but optional for simple goods', () => {
  assert.match(product, /data-product-tab="details" hidden=\{productTab!=='details'\}/);
  assert.match(product, /data-product-tab="variants" hidden=\{productTab!=='variants'\}/);
  assert.match(product, /Product Variants \(Unit-Based Pricing\)/);
  assert.match(product, /id="input-prod-image"/);
  assert.match(product, /Add product photo/);
  assert.match(product, /alt="Product photo preview"/);
  assert.ok(product.indexOf('id="input-prod-image"') < product.indexOf('data-product-tab="details"'));
  assert.match(product, /disabled=\{isSubmitting \|\| isUploadingImage\}/);
  assert.match(product, /setProductTab\('quick'\);setProductValidation\(''\)/);
  assert.match(product, /onClick=\{\(\)=>setProductTab\('details'\)\}/);
  assert.match(product, /notify\.success\(editingProduct/);
});

test('catalog dialogs use viewport portals and table supports bounded scrolling', () => {
  assert.match(product, /isFormOpen && createPortal\(/);
  assert.match(product, /max-h-\[62dvh\] overflow-auto/);
  assert.match(product, /visibleProducts\.map/);
  assert.match(product, /showCatalogMetrics/);
});


test('tabbed product editor keeps required quick entry fields together and validates inactive sections',()=>{
  const start=product.indexOf('data-product-tab="quick"');
  const end=product.indexOf('data-product-tab="details"',start);
  const quick=product.slice(start,end);
  for(const id of ['category','name','sku','barcode','cost','sell','qty','image'])assert.ok(quick.includes('id="input-prod-'+id+'"'),id);
  assert.match(quick,/Pieces per box/);
  assert.match(quick,/Opening loose pieces/);
  assert.match(product,/onInvalidCapture=\{revealInvalidProductField\}/);
  assert.match(product,/event\.preventDefault\(\);\s*if\(invalidProductField\.current\)return/);
  assert.match(product,/field\.closest\('\[data-product-tab\]'\)/);
  assert.match(product,/setProductTab\(tab\)/);
  assert.match(product,/field\.validationMessage/);
  assert.match(product,/if\(field\.isConnected\)field\.focus\(\)/);
  assert.match(product,/productValidation&&<p role="alert"/);
  assert.doesNotMatch(product,/\bnoValidate\b|formNoValidate/);
  assert.match(product,/id="input-prod-reorder"\s+type="number"\s+min="0"/);
});
