import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const ui=readFileSync(new URL('../src/components/PartnerCapitalView.tsx',import.meta.url),'utf8');

test('partner financial functions are separate navigable workspaces, not one long page',()=>{
  assert.match(ui,/type PartnerWorkspace='overview'\|'partners'\|'agreements'\|'capital'\|'profits'\|'history'\|'statement'/);
  assert.match(ui,/aria-label="Partner management workspaces"/);
  assert.match(ui,/aria-pressed=\{group.id===id\}/);
  assert.match(ui,/aria-label="Partner section"/);
  const groups=ui.slice(ui.indexOf('const partnerGroups='),ui.indexOf('export default'));
  const sections=Array.from(groups.matchAll(/sections:\[([^\]]+)\]/g),m=>Array.from(m[1].matchAll(/id:'([^']+)'/g),x=>x[1])).flat();
  assert.deepEqual(sections.sort(),['overview','partners','agreements','capital','profits','history','statement'].sort());
  for(const workspace of ['overview','partners','agreements','capital','profits','history','statement']){
    assert.match(ui,new RegExp("workspace==='"+workspace+"'"));
  }
  assert.match(ui,/navigate\(sections\[0\]\.id\)/);
  assert.match(ui,/if\(item\)navigate\(item.id\)/);
});
test('capital and ownership history remain accessible on dedicated screens',()=>{
  assert.match(ui,/workspace==='capital'&&<section aria-label="Record partner capital"/);
  assert.match(ui,/workspace==='capital'&&<section aria-label="Partner capital entries"/);
  assert.match(ui,/workspace==='history'&&<section aria-label="Partner ownership audit"/);
  assert.match(ui,/workspace==='profits'&&<section aria-label="Approved partner profit allocation"/);
  assert.match(ui,/workspace==='agreements'&&<section aria-label="Effective-dated ownership agreements"/);
  assert.match(ui,/Super Admin Only · Confidential/);
  assert.match(ui,/Post capital and accounting journal/);
  assert.match(ui,/\/api\/ars\/partner-capital\/post/);
  assert.match(ui,/Retry exact request/);
  assert.match(ui,/Record approved allocation \(no money transfer\)/);
});

test('individual partner statement is a dedicated paginated workspace',()=>{
  assert.match(ui,/workspace==='statement'&&<PartnerStatementPanel/);
  const statement=readFileSync(new URL('../src/components/PartnerStatementPanel.tsx',import.meta.url),'utf8');
  assert.match(statement,/capital-statement\?/);
  assert.match(statement,/Opening recorded capital/);
  assert.match(statement,/Closing recorded capital/);
  assert.match(statement,/running_balance/);
  assert.match(statement,/Previous/);
  assert.match(statement,/Next/);
});


test('capital posting form is collapsed by default and exact-request recovery is not obstructed',()=>{
 assert.match(ui,/\[capitalFormOpen,setCapitalFormOpen\]=useState\(false\)/);
 assert.match(ui,/aria-expanded=\{capitalFormOpen\}/);
 assert.match(ui,/capitalFormOpen&&!pending&&createPortal\(/);
 assert.match(ui,/<EditorDialogFrame compact title="Record partner capital"/);
 assert.match(ui,/<form id="partner-capital-form" onSubmit=\{postCapital\}/);
 assert.match(ui,/busy=\{busy\} onClose=\{\(\)=>void closeEditor\('capital'\)\}/);
 assert.match(ui,/disabled=\{busy\|\|!!pending\|\|!storageReady\} onClick=\{openCapitalEditor\}/);
 assert.match(ui,/Request retained. Check committed status or retry the exact request/);
 const capital=ui.slice(ui.indexOf('aria-label="Record partner capital"'),ui.indexOf('aria-label="Partner capital entries"'));
 assert.ok(capital.indexOf('{pending&&')>=0);
 assert.ok(capital.indexOf('{pending&&')<capital.indexOf('{capitalFormOpen&&!pending&&'));
 assert.match(capital,/disabled=\{busy\|\|!!pending\|\|!storageReady\|\|!!capitalIssue\}/);
 assert.match(capital,/Retry exact request/);
 assert.match(capital,/void verifyCapital\(pending\)/);
 const opener=ui.slice(ui.indexOf('const openCapitalEditor='),ui.indexOf('const closeEditor='));
 assert.match(opener,/if\(busy\|\|capitalLock.current\|\|pending\|\|!storageReady\|\|capitalFormOpen\|\|partnerFormOpen\|\|discard.request\)return/);
});
test('registration and capital forms protect drafts without posting during close',()=>{
 const close=ui.slice(ui.indexOf('const closeEditor='),ui.indexOf('const register=async'));
 assert.match(close,/if\(busy\|\|capitalLock.current\|\|registrationLock.current\|\|discard.request\|\|\(kind==='capital'&&pending\)\)return/);
 assert.match(close,/\(kind==='partner'\?partnerDirty:capitalDirty\)&&!await discard.ask/);
 assert.match(close,/event.preventDefault\(\);void closeEditor/);
 assert.doesNotMatch(close,/postCapital\(|sendCapital\(|localStorage.removeItem|requestSubmit/);
 assert.match(ui,/partnerFormOpen&&createPortal/);
 assert.match(ui,/onSubmit=\{register\}/);
 assert.match(ui,/registrationLock.current=true/);
 assert.match(ui,/registrationUnconfirmed\?'Refresh and review':'Cancel'/);
 assert.match(ui,/Math.round\(\(ownershipTotal\+Number\(ownership\)\)\*100\)>10000/);
 assert.match(ui,/body:JSON.stringify\(\{name,ownershipPercent:ownership===''[\s\S]*?null:Number\(ownership\)\}\)/);
});
test('capital posting preserves explicit confirmation, funds validation and exact request reconciliation',()=>{
 assert.match(ui,/type==='Drawing'&&\(selectedAccount.balanceAfterChequeCommitments===undefined\|\|Number\(amount\)>selectedAccount.balanceAfterChequeCommitments\)/);
 assert.match(ui,/window.confirm\('Confirm this actual '/);
 assert.match(ui,/localStorage.setItem\(storageKey,JSON.stringify\(p\)\)/);
 assert.match(ui,/setPending\(p\);await sendCapital\(p\)/);
 assert.match(ui,/result.requestId!==p.requestId/);
 assert.match(ui,/result.consistent!==true/);
 assert.match(ui,/result.journalId!=='partner-capital:'\+result.id/);
 assert.match(ui,/localStorage.getItem\(storageKey\)!==JSON.stringify\(p\)/);
});
