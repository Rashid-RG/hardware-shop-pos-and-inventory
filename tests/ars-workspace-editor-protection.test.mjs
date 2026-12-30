import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8');
const quotes=read('QuotationView'),purchases=read('SupplierPurchaseView'),settings=read('AccountingSettingsView');
test('quotation composer close and Escape only discard after confirmation, never save or convert',()=>{
 const close=quotes.slice(quotes.indexOf('const requestQuotationClose='),quotes.indexOf('const receivingAccounts='));
 assert.match(close,/quotationDirty&&!await confirmation.ask/);
 assert.match(close,/if\(!quotationSaveLock.current\)resetQuotationComposer\(\)/);
 assert.match(close,/useWorkspaceBlocker\(\(\)=>isComposing\|\|quotationSaveLock.current/);
 assert.match(close,/event.preventDefault\(\);void requestQuotationClose\(\)/);
 assert.doesNotMatch(close,/authFetch\(|handleSave\(|handleConvert\(/);
 assert.match(quotes,/quotationSaveLock.current=true;setIsSaving\(true\)/);
 assert.match(quotes,/<fieldset disabled=\{isSaving\|\|quoteCloseBusy\}/);
});
test('PO wizard close cannot create a purchase order or skip the explicit review step',()=>{
 const close=purchases.slice(purchases.indexOf('const requestPOClose='),purchases.indexOf('const [paymentDraft'));
 assert.match(close,/poDirty&&!await poDiscard.ask/);
 assert.match(close,/if\(!poSubmitLock.current\)resetPOComposer\(\)/);
 assert.match(close,/useWorkspaceBlocker\(\(\)=>isPOOpen\|\|poSubmitLock.current/);
 assert.doesNotMatch(close,/onCreatePO\(|handleCreatePurchaseRequest\(/);
 assert.match(purchases,/if\(!isPOOpen\|\|poCloseLock.current\|\|!canModify\|\|isPOSubmitting\|\|poSubmitLock.current\|\|poStep!==2\|\|selectedAddProductId\)return/);
 assert.match(purchases,/<fieldset disabled=\{isPOSubmitting\|\|poCloseBusy\}/);
});
test('company settings guard includes all edited fields and refuses stale mounted source',()=>{
 const snapshot=settings.match(/const settingsSnapshot=\{([^}]+)\}/)?.[1].split(',');
 for(const key of ['storeName','taxRate','currency','invoicePrefix','logoUrl','shopAddress','shopPhone','printFormat','shopProfiles','activeShopId','companyLegalName','companyTagline','businessRegistrationNo','vatRegistrationNo','tinNo','supportPhone','supportEmail','websiteUrl','socialLinks'])assert.ok(snapshot?.includes(key),key);
 assert.match(settings,/useWorkspaceBlocker\(\(\)=>settingsDirty\|\|settingsLock.current\|\|logoLock.current/);
 assert.match(settings,/!settingsDirty&&settingsSource.signature!==settingsSignature/);
 assert.match(settings,/if\(settingsConflict\)\{notify.warning/);
 assert.match(settings,/if\(settingsSignatureRef.current!==settingsSignature\)/);
 assert.match(settings,/setSettingsBaseline\(settingsSnapshot\)/);
 assert.match(settings,/finally\{settingsLock.current=false;setSettingsBusy\(false\);\}/);
 assert.match(settings,/if\(!settingsCanSwitch\(\)\|\|settingsConflict\)return/);
});

test('native dialogs and shared editors retain light surfaces under a dark host',()=>{
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.match(css,/:root\s*\{[^}]*color-scheme:\s*only light/);
 assert.match(css,/:where\(dialog,\s*\[role="dialog"\]:not\(\.fixed\)\)\s*\{[^}]*background-color:\s*white/);
 const frame=read('EditorDialogFrame');
 assert.match(frame,/data-ars-editor/);
 assert.match(frame,/<header[^>]*bg-white[^>]*text-slate-900/);
 for(const name of ['ConfirmationDialog','UnsavedEditorDialog']){
  assert.match(read(name),/<dialog[\s\S]*?className="[^"]*bg-white/,name);
 }
});

test('customer, stock and invoice detail share the expandable panel and a short-window scroll fallback',()=>{
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.match(read('SidePanelFrame'),/data-ars-panel=\{expanded/);
 for(const name of ['CustomerEmployeeView','InventoryView','ReportsView']){
  assert.match(read(name),/<SidePanelFrame\b/,name);
 }
 assert.match(css,/@media \(max-height:480px\)[^{]*\{\s*\[data-ars-editor\], \[data-ars-panel\]\s*\{\s*overflow-y:auto/);
});
