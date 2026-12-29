import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initialInvoiceCustomer,snapshotInvoiceLines,restoreInvoiceLines,canCheckoutWithSavedDraft,restoreLocalInvoicePayment} from '../src/utils/invoiceDraftWorkspace.ts';
const product={id:'p',shopId:'shop-a',name:'Pipe',quantity:15,sellingPrice:20,costPrice:10,sharedStockUnits:{baseUnit:'Piece',units:[{id:'piece',label:'Piece',baseUnits:1,sellingPrice:20},{id:'box',label:'Box',baseUnits:10,sellingPrice:200}]}};
const draft={schema:1,discountMode:'amount',discountInput:'0',paymentMethod:'Credit Account',lines:snapshotInvoiceLines([{product,quantity:1,discount:0,sellingUnitId:'box',unitPrice:200}])};
test('stored line contains identifiers, not a stale product or stock record',()=>{
 assert.equal(draft.lines[0].productId,'p');assert.equal(draft.lines[0].baseUnitsPerSaleUnit,10);
 assert.equal(draft.lines[0].catalogUnitPrice,200);
 assert.equal('product' in draft.lines[0],false);
 const newer={...product,quantity:5,sharedStockUnits:{...product.sharedStockUnits,units:[product.sharedStockUnits.units[0],{...product.sharedStockUnits.units[1],sellingPrice:250}]}};
 const restored=restoreInvoiceLines(draft,[newer],'shop-a',true);
 assert.equal(restored.cart[0].product,newer);assert.equal(restored.cart[0].unitPrice,250);
 assert.equal(restored.cart[0].quantity,1);assert.equal(restored.warnings.length,1);
});
test('missing units, archived products, wrong shop and unauthorized override cannot silently restore',()=>{
 for(const catalog of [[],[{...product,status:'Inactive'}],[{...product,shopId:'shop-b'}],[{...product,sharedStockUnits:undefined}]])assert.throws(()=>restoreInvoiceLines(draft,catalog,'shop-a',true));
 assert.throws(()=>restoreInvoiceLines({...draft,lines:[{...draft.lines[0],customUnitPrice:199}]},[product],'shop-a',false),/manager/);
});
test('saved draft status gates checkout until explicitly resolved',()=>{
 const saved={revision:'r',draft,updatedAt:'now'};
 assert.equal(canCheckoutWithSavedDraft(undefined,false,false,''),false);
 assert.equal(canCheckoutWithSavedDraft(null,false,false,''),true);
 assert.equal(canCheckoutWithSavedDraft(saved,false,false,''),false);
 assert.equal(canCheckoutWithSavedDraft(saved,true,false,''),true);
 assert.equal(canCheckoutWithSavedDraft(saved,true,true,''),false);
 assert.equal(canCheckoutWithSavedDraft(saved,true,false,'conflict'),false);
 const source=readFileSync(new URL('../src/components/POSView.tsx',import.meta.url),'utf8');
 assert.match(source,/requestId:prepared.revision,draftRevision:prepared.revision,recoveryVersion:1/);
 assert.match(source,/expectedRevision:savedInvoice\?\.revision\?\?null,prepareCheckout:true/);
 assert.match(source,/persistDraft\(true,requestBody,printAfterSave\)/);
 assert.match(source,/Continue saved draft/);
 assert.match(source,/Delete saved copy/);
});
test('tab-local payment recovery preserves eligible methods without granting receiving-account authority',()=>{
 assert.deepEqual(restoreLocalInvoicePayment({paymentMethod:'Cash',invoiceAccountId:'cash-1'},true),{method:'Cash',accountId:'cash-1'});
 assert.deepEqual(restoreLocalInvoicePayment({paymentMethod:'Bank Transfer',invoiceAccountId:'bank-1'},true),{method:'Bank Transfer',accountId:'bank-1'});
 assert.deepEqual(restoreLocalInvoicePayment({paymentMethod:'Cash',invoiceAccountId:'cash-1'},false),{method:'Cash',accountId:''});
 assert.deepEqual(restoreLocalInvoicePayment({paymentMethod:'Credit Account',invoiceAccountId:'bank-1'},true),{method:'Credit Account',accountId:''});
 assert.deepEqual(restoreLocalInvoicePayment({paymentMethod:'Credit Card'},true),{method:'Credit Account',accountId:''});
 assert.deepEqual(restoreLocalInvoicePayment({paymentMethod:'unknown'},false),{method:'Credit Account',accountId:''});
 assert.deepEqual(restoreLocalInvoicePayment(null,true),{method:'Credit Account',accountId:''});
 assert.deepEqual(restoreLocalInvoicePayment({paymentMethod:'Cash',invoiceAccountId:'x'.repeat(201)},true),{method:'Cash',accountId:''});
 const source=readFileSync(new URL('../src/components/POSView.tsx',import.meta.url),'utf8');
 assert.match(source,/restoreLocalInvoicePayment\(restoredDraft,managerFinancialPosting\)/);
 assert.match(source,/discountMode, discountInput, paymentMethod, invoiceAccountId, creditDueDate/);
 assert.match(source,/discountMode, discountInput, paymentMethod, invoiceAccountId, wholesaleMetaDraft/);
 assert.match(source,/recovered\?\.method===paymentMethod\?recovered\.id:''/);
});


test('only a unique explicit customer from the active shop can start a new invoice', () => {
 const first={id:'first',shopId:'A'}, buyer={id:'buyer',shopId:'A'};
 const customers=[first,{id:'buyer',shopId:'B'},buyer,{id:'cust-walkin',shopId:'A'}];
 for (const id of [undefined,'','missing','cust-walkin']) {
  assert.equal(initialInvoiceCustomer(null,id,'A',customers),undefined);
 }
 assert.equal(initialInvoiceCustomer(null,'buyer','A',customers),buyer);
 assert.equal(initialInvoiceCustomer(null,'first','B',customers),undefined);
 assert.equal(initialInvoiceCustomer(null,'buyer',undefined,customers),undefined);
 assert.equal(initialInvoiceCustomer(null,'buyer','A',[...customers,buyer]),undefined);
 assert.equal(initialInvoiceCustomer({customer:first},'buyer','A',customers),first);
 assert.equal(initialInvoiceCustomer({},'buyer','A',customers),undefined);
});
