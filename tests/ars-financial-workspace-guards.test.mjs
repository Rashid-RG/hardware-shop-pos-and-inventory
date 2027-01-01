import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDesktopCloseBridge} from '../src/utils/desktopCloseBridge.mjs';
const files=Object.fromEntries(["CustomerEmployeeView","ChequeManagementPanel","SupplierChequePanel","AccountingSettingsView","SupplierPurchaseView"].map(name=>[name,readFileSync(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8')]));
files.App=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
test('financial in-flight guards register against the shared bridge',()=>{
 for(const [name,pattern] of Object.entries({CustomerEmployeeView:/useWorkspaceBlocker\(\(\)=>paymentLock.current\|\|isPaymentSubmitting\)/,ChequeManagementPanel:/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\)/,SupplierChequePanel:/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\)/,AccountingSettingsView:/useWorkspaceBlocker\(\(\)=>expenseLock.current\|\|expenseBusy\)/})){
  assert.match(files[name],pattern);
  assert.match(files[name],/import \{useWorkspaceBlocker\}/);
 }
});
test('accounting internal navigation checks the same bridge before switching',()=>{
 const s=files.AccountingSettingsView;
 assert.match(s,/desktopCloseBridge\(\).inspectNavigation\(\)==='clean'/);
 assert.match(s,/if\(tab===activeTab\|\|!settingsCanSwitch\(\)\|\|!financialNavigationReady\(\)\)return;/);
 assert.match(s,/if\(id===financeWorkspace\|\|!financialNavigationReady\(\)\)return;/);
});
test('procurement guard reflects live locks, unsubmitted return and refund details',()=>{
 const line=files.SupplierPurchaseView.match(/const procurementOperationBlocked=\(\)=>([^;]+);/);
 assert.ok(line);
 const defaults={returnLock:{current:false},refundLock:{current:false},paymentLock:{current:false},returnBusy:false,refundBusy:false,isPaymentSubmitting:false,returnOrder:null,returnSaved:null,refundReturnId:'',canPostReturn:true,refundSaved:null,refundAmount:'',refundAccount:'',refundEvidence:'',refundDate:'today',reportDay:()=> 'today'};
 const get=overrides=>{const env={...defaults,...overrides};return new Function(...Object.keys(env),'return !!('+line[1]+')')(...Object.values(env));};
 assert.equal(get({}),false);
 for(const key of ['returnLock','refundLock','paymentLock'])assert.equal(get({[key]:{current:true}}),true);
 assert.equal(get({returnOrder:{id:'one'}}),true);
 assert.equal(get({returnOrder:{id:'one'},returnSaved:{requestId:'one'}}),false);
 assert.equal(get({refundReturnId:'one',refundAmount:'10'}),true);
 assert.equal(get({refundReturnId:'one',refundAmount:'10',refundSaved:{requestId:'one'}}),false);
 assert.match(files.SupplierPurchaseView,/useWorkspaceBlocker\(procurementOperationBlocked\)/);
});
test('bridge denies native close and navigation while a financial lock is active',()=>{
 const b=createDesktopCloseBridge({length:0});const lock={current:false};const release=b.registerBlocker(()=>lock.current);
 assert.equal(b.inspect(),'clean');lock.current=true;
 assert.equal(b.inspect(),'busy');assert.equal(b.inspectNavigation(),'busy');assert.equal(b.prepareNavigation(),false);assert.equal(b.begin('discard','test'),'rejected');
 lock.current=false;assert.equal(b.inspect(),'clean');release();
});
test('confirmed purchase return refreshes without replay or full window reload',()=>{
 const s=files.SupplierPurchaseView;
 const block=s.slice(s.indexOf('async function postSavedReturn'),s.indexOf('async function submitReturn'));
 assert.match(block,/result.id!==request.requestId/);
 assert.match(block,/localStorage.removeItem\(returnKey\)/);
 assert.match(block,/try\{await onRefreshDb\(\);\}catch/);
 assert.ok(!block.includes('window.location.reload'));
 assert.match(files.App,/onAddSupplierPayment=\{handleAddSupplierPayment\}\s+onRefreshDb=\{handleRefreshDb\}/);
});
test('unconfirmed supplier payment retry is not hidden by payment editor',()=>{
 const s=files.SupplierPurchaseView;
 assert.match(s,/\{financialEnabled && paymentDraft && !pendingPayment && \(/);
 assert.match(s,/onClose=\{closeSupplierPayment\}/);
 assert.match(s,/onClick=\{closeSupplierPayment\}/);
 assert.match(s,/if\(paymentLock.current\|\|isPaymentSubmitting\|\|pendingPayment\)return;/);
 assert.match(s,/localStorage.setItem\(paymentStorageKey,JSON.stringify\(request\)\)/);
 assert.match(s,/submitSavedSupplierPayment\(pendingPayment\)/);
});
