import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const editor=read('src/components/ProductManagementView.tsx');
const dialog=read('src/components/UnsavedEditorDialog.tsx');
test('product draft snapshots include all editable fields and new sessions initialize a clean baseline',()=>{
 const snapshot=editor.match(/const editorSnapshot=JSON.stringify\(\{([^}]+)\}\)/)?.[1].split(',');
 for(const field of ['name','sku','barcode','internalCode','brand','category','costPrice','sellingPrice','quantity','reorderLevel','warranty','description','longDescription','status','location','imageUrl','variants','simpleProductAttributes','newProductMultipleUnits','newBoxFactor','newBoxPrice','newTierPrices','newBoxCount'])assert.ok(snapshot?.includes(field),field);
 assert.ok(!snapshot.includes('productTab'));
 assert.match(editor,/useLayoutEffect\(\(\)=>\{\s*if\(isFormOpen\)setDraftBaseline\(editorSnapshot\);\s*\},\[editorSession,isFormOpen\]\)/);
 assert.equal((editor.match(/setEditorSession\(old=>old\+1\);setDraftBaseline\(null\)/g)||[]).length,2);
});
test('close, cancel, escape and duplicate-product switch use the guarded decision',()=>{
 assert.match(editor,/onClose=\{requestCloseEditor\}/);
 assert.match(editor,/onClick=\{requestCloseEditor\}/);
 assert.match(editor,/requestEditorExit\(\(\)=>handleOpenEdit\(match\)\)/);
 assert.match(editor,/if\(editorDirty\)\{setUnsavedAction\(\{discard\}\);return;\}/);
 assert.match(editor,/event.preventDefault\(\);requestCloseEditor\(\)/);
 assert.match(editor,/if\(choice==='stay'\|\|editorBlocked\)return/);
 assert.match(editor,/if\(choice==='discard'\)\{action.discard\(\);return;\}/);
 assert.match(dialog,/onCancel=\{e=>\{e.preventDefault\(\);onDecision\('stay'\);\}\}/);
 for(const choice of ['stay','discard','save'])assert.ok(dialog.includes("onDecision('"+choice+"')"));
});
test('save decision uses native form validation and retains original API save guards',()=>{
 assert.match(editor,/form.requestSubmit\(\)/);
 assert.doesNotMatch(editor,/\bnoValidate\b|formNoValidate/);
 assert.match(editor,/if\(isSubmitting\|\|submitInFlight.current\|\|isUploadingImage\|\|unsavedAction\)return/);
 assert.match(editor,/submitInFlight.current=true;\s*setIsSubmitting\(true\);\s*try/);
 assert.match(editor,/finally \{\s*submitInFlight.current=false;\s*setIsSubmitting\(false\)/);
 assert.match(editor,/await onEditProduct\(editingProduct.id, \{ \.\.\.payload, expectedStockQuantity:editingProduct.quantity/);
 assert.match(editor,/await onAddProduct\(payload\)/);
 assert.match(editor,/disabled=\{packagingBusy \|\| isSubmitting \|\| isUploadingImage \|\| editorDirty\}/);
});
