import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["src/components/RepresentativeAccountsPanel.tsx","src/components/RepresentativeLoginsPanel.tsx","src/components/AccountingSettingsView.tsx","src/components/ChequeManagementPanel.tsx","src/components/SupplierChequePanel.tsx","src/components/CashHandoversPanel.tsx"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const [accounts,logins,settings,cheques,supplier,handovers]=Object.values(files);
test('representative account and login editors preserve close and eligibility safeguards',()=>{
 for(const s of [accounts,logins]){
  assert.match(s,/<AccountingEditorModal/);
  assert.match(s,/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\|\|open\)/);
  assert.match(s,/if\(!open\|\|busy\|\|lock.current/);
  assert.match(s,/<footer className="shrink-0/);
  assert.match(s,/if\(lock.current\|\|busy\)return;if\(dirty&&!window.confirm/);
  assert.match(s,/setOpen\(false\);setEmployeeId\(''\)/);
 }
 assert.match(accounts,/!data.assignments.some\(r=>r.accountId===a.id\)&&a.balance===0/);
 assert.match(logins,/a.active&&a.employeeRole==='Cashier'&&!data.links.some/);
 assert.match(logins,/!users.some\(u=>u.id===userId\)/);
});
test('overview distinguishes operational totals and preserves guarded navigation',()=>{
 assert.match(settings,/<AccountingReportHeader title="Financial overview"/);
 assert.match(settings,/not audited accounts or a cash-flow statement/);
 assert.match(settings,/Original credit invoice totals, not outstanding debt/);
 assert.match(settings,/Received purchase orders are inventory records, not evidence of payment/);
 assert.match(settings,/activeFinanceNavigation\(currentRole,Boolean\(financialOwner\)/);
 assert.match(settings,/desktopCloseBridge\(\).inspectNavigation\(\)/);
});
test('cheque and handover financial editors retain existing protections and read-only audit history',()=>{
 for(const s of [cheques,supplier,handovers]){
  assert.match(s,/<EditorDialogFrame/);
  assert.match(s,/useWorkspaceBlocker/);
  assert.match(s,/discard.ask/);
  assert.match(s,/lock.current/);
 }
 assert.match(supplier,/<AccountingEditorModal title="Supplier cheque audit history"/);
 assert.match(supplier,/\/history'/);
 assert.match(supplier,/Issued cheques are commitments. Only confirmed clearance posts payment/);
 assert.match(handovers,/Funds move only after office confirmation/);
});
