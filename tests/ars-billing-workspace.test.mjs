import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {billingLayoutPreference,billingShortcut} from '../src/utils/billingWorkspace.ts';
const pos=readFileSync(new URL('../src/components/POSView.tsx',import.meta.url),'utf8');
test('wholesale default, optional layouts and invalid preferences',()=>{
 for(const mode of ['wholesale','grid','quick'])assert.equal(billingLayoutPreference(mode),mode);
 assert.equal(billingLayoutPreference(null),'wholesale');assert.equal(billingLayoutPreference('invalid'),'wholesale');
 assert.match(pos,/encodeURIComponent\(draftOwner\).*encodeURIComponent\(taxConfig.activeShopId\)/);
 assert.match(pos,/aria-label="Billing layout"/);
});
test('shortcuts route only to guarded UI controls and ignore composition and repeats',()=>{
 const key=(key,extra={})=>billingShortcut({key,ctrlKey:false,altKey:false,metaKey:false,shiftKey:false,repeat:false,isComposing:false,...extra});
 assert.equal(key('F2'),'search');assert.equal(key('F3'),'customer');assert.equal(key('F4'),'representative');assert.equal(key('F8'),'review');assert.equal(key('n',{ctrlKey:true}),'new');
 for(const k of ['Enter','F9','F10'])assert.equal(key(k),null);
 assert.equal(key('F8',{repeat:true}),null);assert.equal(key('F2',{isComposing:true}),null);
 assert.match(pos,/control instanceof HTMLButtonElement&&!control.disabled/);
 assert.match(pos,/filteredProducts.length!==1/);
 assert.match(pos,/if\(\(product.variants\?\.length\|\|0\)>1\)return/);
 assert.match(pos,/document.querySelector\('\[aria-modal="true"\],dialog\[open\]'\)/);
});

test('save-only and save-print share guarded checkout and retain printing choice on exact retry',()=>{
 assert.match(pos,/persistDraft\(true,requestBody,printAfterSave\)/);
 assert.match(pos,/printAfterSave\?createPrintWindow\(\):null/);
 assert.match(pos,/submitCheckout=async\(requestBody:string,printAfterSave=pendingPrint\)/);
 assert.match(pos,/restoredDraft\?\.printAfterSave!==false/);
 assert.match(pos,/if\(printAfterSave\)\{/);
 assert.match(pos,/paymentMethod !== 'Credit Account' && !await confirmation\.ask/);
 assert.doesNotMatch(pos,/window\.confirm\(/);
});

test('combined selling-unit picker uses explicit quantities, shared limits and native modal keyboard handling',()=>{
 assert.match(pos,/setPickerQuantities\(initialSellingUnitQuantities\(product.sharedStockUnits,unit.id\)\)/);
 assert.match(pos,/sharedUnitSelectionLimit\(pickerProduct.sharedStockUnits!,pickerProduct.quantity,pickerExisting,pickerQuantities,u.id\)/);
 assert.match(pos,/<dialog ref=\{unitPickerDialog\}/);
 assert.match(pos,/dialog.showModal\(\)/);
 assert.match(pos,/onCancel=\{event=>\{event.preventDefault\(\);setUnitPickerProductId\(null\);\}\}/);
 assert.match(pos,/onSubmit=\{event=>\{event.preventDefault\(\);if\(pickerPlan\)addSelectedUnits\(\);\}\}/);
 assert.match(pos,/type="submit" disabled=\{!pickerPlan\|\|isSubmitting\|\|checkoutUncertain\}/);
});
