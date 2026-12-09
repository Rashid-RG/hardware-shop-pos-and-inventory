import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/CashHandoversPanel.tsx',import.meta.url),'utf8');
test('unrecorded request and decision drafts close only without submitting a financial operation',()=>{
 const close=s.slice(s.indexOf('const closeEditor='),s.indexOf('const send=async'));
 assert.match(s,/draftDirty=!!\(amount\|\|account\|\|note\)/);
 assert.match(close,/if\(busy\|\|lock.current\|\|pending\|\|discard.request\)return/);
 assert.match(close,/dirty&&!await discard.ask/);
 assert.match(close,/confirmLabel:'Discard draft'/);
 assert.match(close,/event.preventDefault\(\);void closeEditor/);
 assert.doesNotMatch(close,/fetch\(|localStorage|requestSubmit/);
 assert.match(s,/onClose=\{\(\)=>void closeEditor\('request'\)\}/);
 assert.match(s,/onClose=\{\(\)=>void closeEditor\('decision'\)\}/);
});
test('request storage must be readable and available cash remains authoritative for the draft',()=>{
 assert.match(s,/setStorageReady\(false\)/);
 assert.match(s,/setStorageReady\(true\)/);
 assert.match(s,/setStorageError\('Unable to read saved handover request/);
 assert.match(s,/if\(manager\|\|!storageReady\|\|discard.request\|\|pending/);
 assert.match(s,/Number\(amount\)>\(data.available\?\?0\)/);
 assert.match(s,/!data.officeAccounts.some\(a=>a.id===account\)/);
 assert.match(s,/localStorage.setItem\(storageKey,JSON.stringify\(request\)\)/);
 assert.match(s,/setPending\(request\);void send\(request\)/);
 assert.match(s,/open&&!manager&&!pending&&createPortal/);
 assert.match(s,/void send\(pending\)/);
});
test('manager decision requires pending state and refreshes after an uncertain outcome',()=>{
 assert.match(s,/!data\?\.handovers.some\(h=>h.id===decision.id&&h.status==='Pending'\)/);
 assert.match(s,/decisionUnconfirmed\|\|\(decision.decision==='Rejected'&&!decision.note.trim\(\)\)/);
 assert.match(s,/setDecisionUnconfirmed\(true\)/);
 assert.match(s,/if\(kind==='decision'&&decisionUnconfirmed\)\{setDecision\(null\);setDecisionUnconfirmed\(false\);setRevision\(n=>n\+1\);return;\}/);
 assert.match(s,/decisionUnconfirmed\?'Refresh and review':'Cancel'/);
 assert.match(s,/body:JSON.stringify\(\{decision:decision.decision,note:decision.note.trim\(\)\}\)/);
 assert.match(s,/if\(h.status!=='Confirmed'\|\|voucherLock.current\)return/);
});
