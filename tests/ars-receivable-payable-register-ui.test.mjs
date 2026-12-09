import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["src/components/ReceivableAgingPanel.tsx","src/components/SupplierPayablePanel.tsx","src/components/PositionRegisterPanel.tsx"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const [receivable,payable,position]=Object.values(files);
test('receivable, payable and balance registration use bounded protected editors and retained retries',()=>{
 for(const s of [receivable,payable,position]){
  assert.match(s,/<AccountingEditorModal/);
  assert.match(s,/<fieldset disabled=\{busy\} className="min-h-0 flex-1 overflow-y-auto/);
  assert.match(s,/<footer className="shrink-0[^"]*border-t/);
  assert.match(s,/useWorkspaceBlocker/);
  assert.match(s,/localStorage.setItem\(key,JSON.stringify\(p\)\)/);
  assert.match(s,/send\(pending\)/);
  assert.match(s,/canApprove&&owner&&!pending&&<AccountingEditorModal/);
  assert.match(s,/if\(lock.current\|\|busy\|\|pending\)return;if\(draftDirty&&!window.confirm/);
 }
});
test('due date close is nonposting, respects lock and pending request and confirms dirty input',()=>{
 for(const s of [receivable,payable]){
  const source=s.slice(s.indexOf('const closeDueDate='),s.indexOf('const data=loaded'));
  const run=(locked,busy,pending,dirty,answer)=>{let closed=0,asked=0;
   new Function('lock','busy','pending','draftDirty','window','setSelected','setDueDate','setEvidence','setError',source+'closeDueDate();')({current:locked},busy,pending,dirty,{confirm(){asked++;return answer;}},()=>closed++,()=>{},()=>{},()=>{});
   return [closed,asked];};
  assert.deepEqual(run(true,false,false,true,true),[0,0]);
  assert.deepEqual(run(false,false,true,true,true),[0,0]);
  assert.deepEqual(run(false,false,false,true,false),[0,1]);
  assert.deepEqual(run(false,false,false,true,true),[1,1]);
  assert.deepEqual(run(false,false,false,false,false),[1,0]);
  assert.match(s,/d.dueDate!==p.dueDate/);
  assert.match(s,/!selected\|\|selected.due_date\|\|!ready\|\|pending\|\|busy\|\|!canApprove\|\|!owner\|\|lock.current/);
 }
 assert.match(receivable,/dueDate<selected.invoice_day/);
 assert.match(payable,/dueDate<selected.order_day/);
});
test('dated carrying balance uses the opened row as a baseline and preserves prior accounting validation',()=>{
 assert.match(position,/initial.current=baseline;setKind\(baseline.kind\);setReference\(baseline.reference\);setLabel\(baseline.label\);setAmount\(baseline.amount\);setDate\(baseline.date\);setEvidence\(baseline.evidence\)/);
 assert.match(position,/kind!==initial.current.kind\|\|reference!==initial.current.reference\|\|label!==initial.current.label\|\|amount!==initial.current.amount\|\|date!==initial.current.date\|\|evidence!==initial.current.evidence/);
 assert.match(position,/if\(!open\|\|!ready\|\|pending\|\|busy\|\|!canApprove\|\|!owner\|\|lock.current/);
 assert.match(position,/date>today/);
 assert.match(position,/n<0&&!\['Opening equity','Retained earnings'\].includes\(kind\)/);
 assert.match(position,/d.id!==p.requestId/);
});
test('supplier reconciliation remains read only and exports retain complete filtered sets',()=>{
 assert.match(payable,/<AccountingEditorModal title="Supplier order reconciliation"/);
 const source=payable.slice(payable.indexOf('function SupplierReconciliationDialog'));
 assert.match(source,/d.order\?\.id!==orderId/);
 assert.doesNotMatch(source,/method:\s*['"]POST/);
 assert.match(payable,/rows:orders.map/);
 assert.match(receivable,/rows:invoiceMode\?invoices.map/);
 assert.match(position,/rows:filtered.map/);
});
