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
  assert.match(source,/onSubmit=\{save\}>\s*<div className="min-h-0 flex-1 overflow-y-auto[^>]*>\s*<fieldset disabled=\{busy\|\|!!pending\}/);
  assert.match(source,/<\/fieldset>\s*<\/div>\s*<footer className="shrink-0 border-t/);
  assert.match(source,/compact=\{mode!=='Register'\}/);
  assert.match(source,/<footer[^>]+>[\s\S]*role="status"[\s\S]*aria-describedby=/);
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

import ts from 'typescript';
const panel=read('ChequeManagementPanel');
// Exercise the component's actual selectors with a fixed business day.
const logic=panel.slice(panel.indexOf('  const eligible='),panel.indexOf('  function open('));
const state={
 shopId:'s',today:'2026-12-30',customers:[{id:'c',shopId:'s',creditBalance:3300}],
 transactions:[{id:'i',invoiceNumber:'INV-19',customerId:'c',shopId:'s',paymentMethod:'Credit Account',status:'Completed'}],
 customerId:'c',invoiceId:'i',historical:[],rows:[],banks:[],filter:'All',search:'',
 mode:'Register',number:'000001',bank:'Demo Bank',drawer:'Sample',amount:'1000',received:'2026-12-30',due:'2026-12-30',
 selected:null,date:'2026-12-30',deposit:'',note:''
};
const compiled=ts.transpileModule('function check({'+Object.keys(state).join(',')+'}){'+logic+'return {visible,formIssue}}',
 {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const check=Function(compiled+';return check;')();
test('cheque footer explains missing fields and permits valid dated amounts',()=>{
 const issue=changes=>check({...state,...changes}).formIssue;
 assert.match(issue({amount:''}),/amount/);
 assert.match(issue({amount:'1.009'}),/decimals/);
 assert.match(issue({received:'2026-12-31'}),/received date/);
 assert.match(issue({due:''}),/cheque date/);
 assert.match(issue({due:'2026-12-29'}),/precede receipt/);
 assert.match(issue({invoiceId:'wrong'}),/eligible invoice/);
 assert.equal(issue({}),'');
 assert.equal(issue({due:'2027-01-03'}),'');
});
test('customer cheque filters scope invoice references and separate post-dated receipts from deposits',()=>{
 const cheque={customerId:'c',invoiceId:'i',status:'Received',dueDate:state.today};
 const data={...state,rows:[cheque,{...cheque,dueDate:'2027-01-01'},{...cheque,status:'Deposited'}]};
 assert.deepEqual(check({...data,filter:'Due now'}).visible,[cheque]);
 assert.deepEqual(check({...data,filter:'Post-dated'}).visible,[data.rows[1]]);
 assert.equal(check({...data,search:'inv-19'}).visible.length,3);
 for(const change of [{shopId:'other'},{customerId:'other'}]){
  assert.equal(check({...data,search:'inv-19',transactions:[{...state.transactions[0],...change}]}).visible.length,0);
 }
});
test('deposit requires an eligible bank and due date, return and bounce require reasons',()=>{
 const deposit={...state,mode:'Deposited',selected:{receivedDate:'2026-12-29',dueDate:state.due}};
 assert.match(check(deposit).formIssue,/active bank/);
 const ready={...deposit,banks:[{id:'bank'}],deposit:'bank'};
 assert.match(check({...ready,date:'2026-12-29'}).formIssue,/cheque date/);
 assert.equal(check(ready).formIssue,'');
 for(const mode of ['Bounced','Returned','Cancelled']){
  assert.match(check({...ready,mode}).formIssue,/reason/);
  assert.equal(check({...ready,mode,note:'Test reason'}).formIssue,'');
 }
});
