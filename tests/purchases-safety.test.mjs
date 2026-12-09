import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const db = readFileSync(new URL('../backend/db.ts', import.meta.url), 'utf8');
const routes = server.split("app.post('/api/purchases'")[1]?.split('// Suppliers Routes')[0] || '';

test('purchase routes use row-level database transactions and never rewrite all tables', () => {
  assert.match(routes, /await createPurchaseOrder\(po,\(client,event\)=>enqueueBusinessOwnerEvent\(client,event,getActiveShopContext\(db,req\)\.activeShopName\)\)/);
  const create = db.split('export const createPurchaseOrder = ')[1]?.split('export const receivePurchaseOrder')[0] || '';
  assert.match(create, /if\(queuePurchaseEmail&&po\.shopId\)[^\n]+\s+await client\.query\('COMMIT'\)/);
  assert.match(create, /await client\.query\('ROLLBACK'\)/);
  assert.match(routes, /Direct full-order stock posting is disabled/);
  assert.doesNotMatch(routes, /await receivePurchaseOrder\(po\.id, activeShopId/);
  assert.match(routes, /await updatePurchaseOrderStatus\(po\.id, activeShopId/);
  assert.doesNotMatch(routes, /await saveDb\(\)/);
});

test('purchase supplier, product and order ownership are shop scoped', () => {
  assert.match(routes, /item\.id === supplierId && item\.shopId === activeShopId/);
  assert.match(routes, /p\.id === item\?\.productId && p\.shopId === activeShopId/);
  assert.match(routes, /item\.id === req\.params\.id && item\.shopId === activeShopId/);
});

test('receiving uses PostgreSQL row locking and prevents duplicate stock receipt', () => {
  const receive = db.split('export const receivePurchaseOrder = ')[1]?.split('export const updatePurchaseOrderStatus')[0] || '';
  assert.match(receive, /shop_id = \$2 FOR UPDATE/);
  assert.match(receive, /Purchase order already received/);
  assert.match(receive, /Cannot receive an empty purchase order/);
  assert.match(receive, /await client\.query\('ROLLBACK'\)/);
});


const procurement = readFileSync(new URL('../src/components/SupplierPurchaseView.tsx', import.meta.url), 'utf8');

test('supplier registration, purchase composer and payment use bounded editor popups',()=>{
  for(const [title,busy] of [['Register supplier','isSupSubmitting'],['Create purchase order','isPOSubmitting'],['Record supplier payment','isPaymentSubmitting']]){
    const start=procurement.indexOf('title="'+title+'"');
    const end=procurement.indexOf('</EditorDialogFrame>',start);
    assert.ok(start>0&&end>start,title);
    const editor=procurement.slice(start,end);
    const guard=title==='Create purchase order'?busy+'||poCloseBusy':busy;
    assert.ok(editor.includes('busy={'+guard+'}'),title);
    assert.match(editor,/min-h-0 flex-1 overflow-y-auto/);
    assert.match(editor,/shrink-0 [^"]*border-t/);
    assert.ok(editor.includes('disabled={'+guard+'}'),title);
  }
});

test('supplier registration reveals the saved company and purchase submission validates supplier before entering busy state',()=>{
  assert.match(procurement,/await onAddSupplier\(\{[\s\S]*?\}\);[\s\S]*?setSearchTerm\(supCompany\.trim\(\)\);setVisibleSupplierCount\(12\);/);
  const start=procurement.indexOf('const handleCreatePurchaseRequest = async');
  const end=procurement.indexOf('// Filter supplier listings',start);
  const submit=procurement.slice(start,end);
  assert.match(submit,/if\(!isPOOpen\|\|poCloseLock\.current\|\|!canModify\|\|isPOSubmitting\|\|poSubmitLock\.current\|\|poStep!==2\|\|selectedAddProductId\)return;/);
  const selected=submit.indexOf('const matchSup = suppliers.find');
  const invalid=submit.indexOf('if (!matchSup)');
  const busy=submit.indexOf('setIsPOSubmitting(true)');
  const post=submit.indexOf('await onCreatePO');
  assert.ok(selected>=0&&invalid>selected&&busy>invalid&&post>busy);
  assert.match(submit,/finally \{\s*poSubmitLock\.current=false;setIsPOSubmitting\(false\)/);
  assert.match(procurement,/disabled=\{isPOSubmitting \|\| poCloseBusy \|\| !suppliers\.some\(s=>s\.id===poSupplierId\) \|\| poItems\.length === 0\}/);
  assert.match(procurement,/busy=\{isPOSubmitting\|\|poCloseBusy\} onClose=\{\(\)=>void requestPOClose\(\)\}/);
  assert.match(procurement,/if\(poSubmitLock\.current\|\|isPOSubmitting\|\|poCloseLock\.current\)return;/);
});

test('payment popup retains exact request retry and financial account safeguards',()=>{
  const start=procurement.indexOf('async function submitSavedSupplierPayment');
  const end=procurement.indexOf('const orderSupplierOptions',start);
  const submit=procurement.slice(start,end);
  assert.match(submit,/if\(paymentLock\.current\)return;/);
  assert.match(submit,/!paymentDraft \|\| paymentLock\.current \|\| pendingPayment/);
  assert.match(submit,/compatibleSources\.some\(a=>a\.id===sourceId&&a\.balance>=amount\)/);
  assert.match(submit,/localStorage\.setItem\(paymentStorageKey,JSON\.stringify\(request\)\)/);
  assert.match(submit,/await submitSavedSupplierPayment\(request\)/);
  assert.match(procurement,/submitSavedSupplierPayment\(pendingPayment\)/);
  assert.match(procurement,/disabled=\{isPaymentSubmitting\|\|!!pendingPayment\|\|!supplierPaymentReady\}/);
});


test('purchase wizard requires supplier, completed item selection and review before posting',()=>{
  assert.match(procurement,/<WizardProgress steps=\{\["Supplier","Order items","Review & create"\]\} step=\{poStep\}/);
  assert.match(procurement,/hidden=\{poStep!==0\}/);
  assert.match(procurement,/hidden=\{poStep!==1\}/);
  assert.match(procurement,/nextDisabled=\{!suppliers\.some\(s=>s\.id===poSupplierId\)\|\|\(poStep===1&&\(poItems\.length===0\|\|!!selectedAddProductId\)\)\}/);
  assert.match(procurement,/\{poStep===2&&<button\s+id="btn-po-create-submit"/);
  assert.match(procurement,/poSubmitLock\.current=true;setIsPOSubmitting\(true\)/);
  assert.match(procurement,/onBack=\{\(\)=>setPOStep\(n=>Math\.max\(0,n-1\)\)\}/);
  assert.match(procurement,/items: poItems/);
  assert.match(procurement,/Choose a valid purchasing U\/M/);
  assert.match(procurement,/Receiving and payment are separate operations/);
});
