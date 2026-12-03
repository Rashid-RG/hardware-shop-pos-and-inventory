import test from 'node:test';
import assert from 'node:assert/strict';
import {financeNavigation,activeFinanceNavigation} from '../src/utils/financeNavigation.ts';
import {readFileSync} from 'node:fs';

const ids=groups=>groups.flatMap(g=>g.items.map(i=>i.id));
const original=['overview','logins','handover','repaccounts','accounts','cheques','suppliercheques','reconcile','historical','receivables','payables','coa','opening','ledger','mapping','register','position','valuation','importexpense','profit','cashflow','statements'];
test('every original accounting workspace occurs exactly once in seven categories',()=>{
 const groups=financeNavigation('Super Admin',true);
 assert.equal(groups.length,7);
 assert.deepEqual(ids(groups).sort(),original.slice().sort());
 const source=readFileSync(new URL('../src/components/AccountingSettingsView.tsx',import.meta.url),'utf8');
 for(const id of original)assert.ok(source.includes("financeWorkspace==='"+id+"'"),'Missing panel '+id);
});
test('role and owner restrictions are preserved and unavailable selections fail closed to overview',()=>{
 const manager=ids(financeNavigation('Store Manager',true));
 assert.deepEqual(manager.sort(),original.filter(id=>!['logins','historical'].includes(id)).sort());
 assert.deepEqual(ids(financeNavigation('Super Admin',false)).sort(),original.filter(id=>!['handover','historical'].includes(id)).sort());
 assert.deepEqual(ids(financeNavigation('Store Manager',false)).sort(),original.filter(id=>!['logins','handover','historical'].includes(id)).sort());
 for(const role of ['Inventory Staff','Sales Representative'])assert.deepEqual(ids(financeNavigation(role,true)),['overview']);
 assert.equal(activeFinanceNavigation('Store Manager',true,'historical').item.id,'overview');
 assert.equal(activeFinanceNavigation('Super Admin',false,'handover').item.id,'overview');
 assert.equal(activeFinanceNavigation('Super Admin',true,'cheques').group.id,'money');
 assert.equal(activeFinanceNavigation('Super Admin',true,'cashflow').group.id,'reports');
});
