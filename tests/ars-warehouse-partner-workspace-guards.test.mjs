import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["CashHandoversPanel","MixedInvoiceRefundPanel","PartialReceiptPanel","LandedCostApprovalPanel","ImportShipmentView","PartnerCapitalView"].map(name=>[name,readFileSync(new URL('../src/components/'+name+'.tsx',import.meta.url),'utf8')]));
test('cash handover and invoice refund register live close guards',()=>{
 assert.match(files.CashHandoversPanel,/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\|\|!!decision\|\|\(open&&!pending\)\)/);
 assert.match(files.MixedInvoiceRefundPanel,/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\|\|reviewOpen\)/);
 assert.match(files.MixedInvoiceRefundPanel,/const closeReview=\(\)=>\{if\(lock.current\|\|closeBlocked\)return;/);
 assert.match(files.MixedInvoiceRefundPanel,/refundReviewFingerprint:preview.reviewFingerprint/);
});
test('warehouse refresh preserves entered quantities and ignores older replies',async()=>{
 const s=files.PartialReceiptPanel;
 const start=s.indexOf('const refresh = async () => {'),end=s.indexOf('useEffect(() => { void refresh()',start);
 assert.ok(start>=0&&end>start);
 const writes=[],requests=[],refreshGeneration={current:0};
 const env={refreshGeneration,poId:'PO',headers:{},fetch:()=>new Promise(r=>requests.push(r)),setLoading:v=>writes.push(['loading',v]),setBalancesVerified:v=>writes.push(['verified',v]),setOverview:v=>writes.push(['overview',v]),setError:v=>writes.push(['error',v])};
 const refresh=new Function(...Object.keys(env),s.slice(start,end)+'return refresh;')(...Object.values(env));
 const p=refresh(),q=refresh();
 requests[1]({ok:true,json:async()=>({items:[2],batches:[]})});await q;
 requests[0]({ok:true,json:async()=>({items:[1],batches:[]})});await p;
 assert.deepEqual(writes.filter(([k])=>k==='overview'),[['overview',{items:[2],batches:[]}]]);
 assert.equal(writes.filter(([k])=>k==='verified').at(-1)[1],true);
 assert.ok(!s.slice(start,end).includes('setQuantities'));
 const fail=refresh();requests[2]({ok:false,json:async()=>({error:'offline'})});await fail;
 assert.equal(writes.filter(([k])=>k==='verified').at(-1)[1],false);
});
test('receiving validation refuses stale balances and missing or excessive lines',()=>{
 const s=files.PartialReceiptPanel;
 const a=s.indexOf('const enteredLineCount='),b=s.indexOf('const submit = async',a);
 const check=new Function('quantities','selected','overview','balancesVerified',s.slice(a,b)+'return valid;');
 const overview={items:[{purchaseOrderItemId:1,remaining:4}]};
 const selected=[{purchaseOrderItemId:1,quantity:2}];
 assert.equal(check({1:'2'},selected,overview,true),true);
 assert.equal(check({1:'2'},selected,overview,false),false);
 assert.equal(check({1:'2',2:'1'},selected,overview,true),false);
 assert.equal(check({1:'5'},[{purchaseOrderItemId:1,quantity:5}],overview,true),false);
 assert.match(s,/const request = pendingReceipt \|\| \{ requestKey, note, items: selected \}/);
 assert.match(s,/setPendingReceipt\(null\); setRequestKey\(crypto.randomUUID\(\)\); setNote\(''\);setQuantities\(\{\}\)/);
});
test('warehouse and landed cost close actions never post or discard preserved receipts',()=>{
 const s=files.PartialReceiptPanel;
 assert.match(s,/if\(posting.current\|\|saving\|\|pendingReceipt\)return;/);
 assert.match(s,/draftDirty&&!window.confirm/);
 assert.equal((s.match(/onClick=\{closeReceiving\}/g)||[]).length,2);
 assert.match(files.LandedCostApprovalPanel,/useWorkspaceBlocker\(\(\)=>lock.current\|\|busy\)/);
 assert.match(files.LandedCostApprovalPanel,/!pending&&evidence.trim\(\)&&!window.confirm/);
});
test('shipment registration requires explicit discard and keeps existing final-step admission',()=>{
 const s=files.ImportShipmentView;
 assert.match(s,/useWorkspaceBlocker\(\(\)=>registrationLock.current\|\|saving\|\|registerOpen\)/);
 assert.match(s,/shipmentDirty&&!window.confirm/);
 assert.match(s,/onClose=\{closeRegistration\}/);
 assert.match(s,/onClick=\{closeRegistration\}/);
 assert.match(s,/registrationLock.current\|\|loading\|\|shipmentStep!==2/);
});
test('partner inline draft guard prevents navigation until explicit save or discard',()=>{
 const s=files.PartnerCapitalView;
 assert.match(s,/useWorkspaceBlocker\(partnerOperationBlocked\)/);
 assert.match(s,/if\(partnerOperationBlocked\(\)\)/);
 assert.match(s,/onClick=\{discardAgreement\}/);
 assert.match(s,/onClick=\{discardProfit\}/);
 assert.match(s,/setAgreementEdited\(true\)/);
 assert.match(s,/setProfitEdited\(true\)/);
 assert.match(s,/permanentLock.current=true;setBusy\(true\)/);
 assert.match(s,/if\(busy\|\|permanentLock.current\)return;/);
 assert.match(s,/setAgreementReference\(''\);setAgreementEdited\(false\);await refresh/);
 assert.match(s,/setProfitNote\(''\);setProfitEdited\(false\)/);
});
