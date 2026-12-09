import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["src/components/OpeningBalancePanel.tsx","src/components/FinancialReconciliationPanel.tsx"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const opening=files['src/components/OpeningBalancePanel.tsx'],recon=files['src/components/FinancialReconciliationPanel.tsx'];
test('opening proposal has fixed review actions and cannot submit outside final balanced step',()=>{
 assert.match(opening,/<AccountingEditorModal title="Opening balance wizard"/);
 assert.match(opening,/<WizardProgress steps=\{\['Cutover & evidence','Account balances','Review & submit'\]\} step=\{step-1\}/);
 assert.match(opening,/if\(step!==3\|\|busy\|\|lock.current\|\|!valid\|\|!date\|\|!evidence.trim\(\)\|\|pending\|\|!canManage\)return/);
 assert.match(opening,/debit===credit&&debit>0n/);
 assert.match(opening,/sessionStorage.setItem\(key,JSON.stringify\(p\)\)/);
 assert.match(opening,/d.id!==p.id\|\|d.postingActivated!==false/);
 assert.match(opening,/<footer className="shrink-0 border-t/);
});
test('opening draft close never submits, ignores active and pending requests and requires discard confirmation',()=>{
 const source=opening.slice(opening.indexOf('const closeProposal='),opening.indexOf('const closeReview='));
 const run=(lock,busy,pending,dirty,answer)=>{let closed=0,asked=0;
 new Function('lock','busy','pending','proposalDirty','window','setStep','setDate','setEvidence','setLines','setError',source+'closeProposal();')({current:lock},busy,pending,dirty,{confirm(){asked++;return answer;}},()=>closed++,()=>{},()=>{},()=>{},()=>{});
 return [closed,asked];};
 assert.deepEqual(run(true,false,false,true,true),[0,0]);
 assert.deepEqual(run(false,false,true,true,true),[0,0]);
 assert.deepEqual(run(false,false,false,true,false),[0,1]);
 assert.deepEqual(run(false,false,false,true,true),[1,1]);
 assert.deepEqual(run(false,false,false,false,false),[1,0]);
});
test('documentary evidence blocks parent review, close and destructive snapshot refresh',()=>{
 assert.match(opening,/const blocksParent=\(\)=>lock.current\|\|busy\|\|open\|\|!!pending/);
 assert.match(opening,/documentGuard.current=blocksParent/);
 assert.match(opening,/if\(documentGuard.current\(\)\)\{setReviewError/);
 assert.match(opening,/busy\|\|documentGuard.current\(\)\|\|!reviewEvidence.trim\(\)/);
 assert.match(opening,/if\(!documentGuard.current\(\)&&!parentLocked\(\)\)/);
 assert.match(opening,/if\(!canManage\|\|lock.current\|\|parentLocked\(\)\)return/);
 assert.match(opening,/documentDirty&&!window.confirm/);
 assert.match(opening,/Retry identical submission/);
 assert.match(opening,/d.activationAllowed!==false/);
});
test('reconciliation uses bounded modal and exposes preserved retry without new posting',()=>{
 assert.match(recon,/\{open&&!pending&&<AccountingEditorModal/);
 assert.match(recon,/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\|\|\(open&&!pending\)\)/);
 assert.match(recon,/if\(lock.current\|\|busy\|\|pending\)return;if\(draftDirty&&!window.confirm/);
 assert.match(recon,/<fieldset disabled=\{busy\|\|loading\}/);
 assert.match(recon,/localStorage.setItem\(key,JSON.stringify\(request\)\)/);
 assert.match(recon,/send\(pending,true\)/);
 assert.match(recon,/data.id!=='reconcile-'\+request.requestId/);
 assert.match(recon,/variance!==0&&!note.trim\(\)/);
 assert.match(recon,/No ledger adjustment made/);
});
