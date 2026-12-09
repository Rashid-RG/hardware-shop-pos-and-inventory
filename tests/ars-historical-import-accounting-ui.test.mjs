import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["src/components/HistoricalSupplierRegister.tsx","src/components/HistoricalSupplierSettlementDialog.tsx","src/components/HistoricalCostReviewPanel.tsx","src/components/ImportExpenseReviewPanel.tsx","src/components/SupplierPayablePanel.tsx"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const [supplier,settlement,cost,imports,payables]=Object.values(files);
test('historical supplier registration review and activation are separate bounded editors',()=>{
 for(const title of ['Historical supplier bill','Review historical supplier bill','Activate historical debt'])assert.ok(supplier.includes('<AccountingEditorModal title="'+title+'"'));
 assert.match(supplier,/useWorkspaceBlocker\(activeEditor\)/);
 assert.match(supplier,/JSON.stringify\(form\)!==JSON.stringify\(empty\(\)\)&&!window.confirm/);
 assert.match(supplier,/confirmNewDebt:true,evidence:activationEvidence/);
 assert.match(supplier,/localStorage.setItem\(key,JSON.stringify\(draft\)\)/);
 assert.match(supplier,/!activation\|\|!canApprove\|\|!owner\|\|!confirmed\|\|!activationEvidence.trim\(\)/);
 assert.match(payables,/desktopCloseBridge\(\).inspectNavigation\(\)!=='clean'/);
});
test('historical payment cannot close during submission or uncertain in-memory retry',()=>{
 assert.match(settlement,/<AccountingEditorModal title="Historical supplier settlement"/);
 assert.match(settlement,/if\(lock.current\|\|busy\|\|pending\)return;if\(dirty&&!window.confirm/);
 assert.match(settlement,/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\|\|!!pending\|\|dirty\)/);
 assert.match(settlement,/draft=pending\|\|\{requestId:crypto.randomUUID\(\)/);
 assert.match(settlement,/Math.round\(n\*100\)<=Math.round\(remaining\*100\)/);
});
test('historical cost editor keeps original cost comparison and exact saved correction',()=>{
 assert.match(cost,/<AccountingEditorModal title="Historical cost review"/);
 assert.match(cost,/expectedCost:selected.current_cost/);
 assert.match(cost,/d.id!==p.requestId/);
 assert.match(cost,/localStorage.setItem\(storageKey,JSON.stringify\(p\)\)/);
 assert.match(cost,/send\(pending\)/);
 const source=cost.slice(cost.indexOf('const closeReview='),cost.indexOf('const queryKey='));
 const run=(locked,pending,dirty,answer)=>{let closed=0,asked=0;new Function('lock','busy','pending','dirty','window','setSelected','setCost','setReason','setEvidence','setError',source+'closeReview();')({current:locked},false,pending,dirty,{confirm(){asked++;return answer;}},()=>closed++,()=>{},()=>{},()=>{},()=>{});return [closed,asked];};
 assert.deepEqual(run(true,false,true,true),[0,0]);assert.deepEqual(run(false,true,true,true),[0,0]);assert.deepEqual(run(false,false,true,false),[0,1]);assert.deepEqual(run(false,false,true,true),[1,1]);assert.deepEqual(run(false,false,false,false),[1,0]);
});
test('import linking and creditor payment use bounded dialogs without replacing existing eligibility rules',()=>{
 assert.match(imports,/<AccountingEditorModal title="Link verified import payment"/);
 assert.match(imports,/<AccountingEditorModal title="Creditor payments"/);
 assert.match(imports,/Number\(e.amount\)>remaining\(a,kind\)/);
 assert.match(imports,/expectedAmount:Number\(e.amount\)/);
 assert.match(imports,/if\(!canChangeShipment\(\)\)return;setApprovalId/);
 assert.match(imports,/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\|\|!!payment\|\|\(!pending&&\(obligationOpen\|\|obligationDirty\|\|!!review\)\)\)/);
 assert.match(imports,/onClick=\{clearObligation\}/);
 assert.match(imports,/<AccountingEditorModal title="Register creditor obligation"/);
 assert.match(imports,/closeLabel="Close obligation review"/);
 assert.match(imports,/if\(!pending&&paymentDirty&&!window.confirm/);
 assert.match(imports,/Retry exact payment/);
 assert.match(imports,/Number\(amount\)>Number\(obligation.outstanding\)/);
});
