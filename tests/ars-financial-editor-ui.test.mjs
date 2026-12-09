import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8');

test('financial forms share a bounded popup with always visible actions',()=>{
 for(const [name,handler,busy] of [
  ['ChequeManagementPanel','save','busy'],
  ['SupplierChequePanel','save','busy'],
  ['CashHandoversPanel','submit','busy'],
  ['CashHandoversPanel','decide','busy'],
  ['AccountingSettingsView','handleLogManualExpense','expenseBusy']
 ]){
  const source=read(name);
  const form=source.indexOf('onSubmit={'+handler+'}');
  const start=source.lastIndexOf('<EditorDialogFrame',form);
  const end=source.indexOf('</EditorDialogFrame>',form);
  assert.ok(start>=0&&form>start&&end>form,name+' '+handler);
  const editor=source.slice(start,end);
  assert.ok(editor.includes('busy={'+busy+'}'));
  assert.match(editor,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(editor,/shrink-0 border-t/);
  assert.ok(editor.includes('disabled={'+busy+'}'));
 }
});

test('cheque forms preserve explicit bank clearance confirmation and original request protection',()=>{
 for(const [name,issue] of [['ChequeManagementPanel','formIssue'],['SupplierChequePanel','issue']]){
  const source=read(name);
  const start=source.indexOf('async function save(');
  const handler=source.slice(start,source.indexOf('return (',start)>start?source.indexOf('return (',start):source.length);
  assert.match(handler,/window\.confirm\(/);
  assert.match(handler,/localStorage\.setItem\(storageKey,JSON\.stringify\(/);
  assert.match(source,new RegExp('disabled=\\{busy\\|\\|!!pending\\|\\|!ready\\|\\|!!'+issue+'\\}'));
 }
});

test('cash handover and expense retain account, amount and durable request validation',()=>{
 const cash=read('CashHandoversPanel');
 assert.match(cash,/!data\.officeAccounts\.some\(a=>a\.id===account\)/);
 assert.match(cash,/Number\(amount\)>\(data\.available\?\?0\)/);
 assert.match(cash,/localStorage\.setItem\(storageKey,JSON\.stringify\(request\)\)/);
 assert.match(cash,/decision\.decision==='Rejected'&&!decision\.note\.trim\(\)/);
 const expense=read('AccountingSettingsView');
 assert.match(expense,/expenseLock\.current\|\|expensePending\|\|!expenseReady/);
 assert.match(expense,/chosenExpenseAccount\.balance<expAmt/);
 assert.match(expense,/localStorage\.setItem\(expenseKey,JSON\.stringify\(request\)\)/);
 assert.match(expense,/disabled=\{expenseBusy\|\|expenseLoading\|\|!!expensePending\|\|!expenseReady\|\|!expenseSource\}/);
});
