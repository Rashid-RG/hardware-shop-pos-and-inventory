import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8');
for(const name of ['ChequeManagementPanel','SupplierChequePanel']){
 const source=read(name);
 test(name+' protects unrecorded cheque details without submitting or deleting requests',()=>{
  const close=source.slice(source.indexOf('async function closeEditor()'),source.indexOf('const headers='));
  assert.match(source,/const draftDirty=!!mode/);
  assert.match(source,/initialDate.current=today;setMode\(action\)|initialDate.current=today;\s*setMode\(action\)/);
  assert.match(close,/if\(!mode\|\|busy\|\|lock.current\|\|pending\|\|discard.request\)return/);
  assert.match(close,/draftDirty&&!await discard.ask/);
  assert.match(close,/confirmLabel:'Discard draft'/);
  assert.match(close,/event.preventDefault\(\);void closeEditor\(\)/);
  assert.doesNotMatch(close,/localStorage|requestSubmit|await send\(|fetch\(/);
  assert.match(source,/onClose=\{\(\)=>void closeEditor\(\)\}/);
  assert.match(source,/onClick=\{\(\)=>void closeEditor\(\)\}>Close/);
 });
 test(name+' exposes pending request controls outside the editor and retains explicit clearance validation',()=>{
  assert.match(source,/\{mode&&!pending&&createPortal\(/);
  assert.match(source,/onSubmit=\{save\}><fieldset disabled=\{busy\|\|!!pending\}/);
  assert.match(source,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(source,/shrink-0 border-t/);
  assert.match(source,/mode==='Cleared'&&!window.confirm/);
  assert.match(source,/localStorage.setItem\(storageKey,JSON.stringify\(/);
  assert.match(source,/onClick=\{\(\)=>void send\(pending\)\}/);
  assert.match(source,/onSubmit=\{save\}/);
  assert.match(source,/Unrecorded cheque details/);
  assert.doesNotMatch(source,/\bnoValidate\b|formNoValidate/);
 });
}
test('supplier pending request continues to offer independent committed-event reconciliation',()=>{
 const s=read('SupplierChequePanel');
 assert.match(s,/onClick=\{\(\)=>void reconcile\(pending\)\}/);
 assert.match(s,/d.chequeId===expectedId&&d.operation===expectedOperation/);
 assert.match(s,/Committed event differs from the saved request/);
});
