import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const files=Object.fromEntries(["src/components/AccountingEditorModal.tsx","src/components/ChartOfAccountsPanel.tsx","src/components/LedgerMappingPanel.tsx","src/components/FinancialAccountsPanel.tsx"].map(path=>[path,readFileSync(new URL('../'+path,import.meta.url),'utf8')]));
const modal=files['src/components/AccountingEditorModal.tsx'],chart=files['src/components/ChartOfAccountsPanel.tsx'],mapping=files['src/components/LedgerMappingPanel.tsx'],accounts=files['src/components/FinancialAccountsPanel.tsx'];
test('accounting modal uses native focus and guarded Escape instead of backdrop dismissal',()=>{
 assert.match(modal,/dialog\.showModal\(\)/);
 assert.match(modal,/onCancel=\{event=>\{event.preventDefault\(\);if\(!busy\)onClose\(\);\}\}/);
 assert.match(modal,/previous\?\.isConnected\)previous.focus\(\)/);
 assert.match(modal,/<EditorDialogFrame[^>]+busy=\{busy\}[^>]+onClose=\{onClose\}/);
});
test('chart, mapping and financial account editors keep scroll body and fixed actions',()=>{
 for(const source of [chart,mapping,accounts]){
  assert.match(source,/<AccountingEditorModal/);
  assert.match(source,/min-h-0 flex-1 overflow-y-auto/);
  assert.match(source,/<footer className="shrink-0[^"]*border-t/);
  assert.match(source,/useWorkspaceBlocker/);
  assert.match(source,/type="submit"/);
 }
});
test('chart account close respects original fields, dirty confirmation and synchronous lock',()=>{
 const code=chart.slice(chart.indexOf('const closeDraft='),chart.indexOf('const closeSeed='));
 const run=(locked,busy,dirty,answer)=>{let closed=0,asked=0;
  new Function('lock','busy','draftDirty','window','setDraft','setError',code+'closeDraft();')({current:locked},busy,dirty,{confirm(){asked++;return answer;}},()=>closed++,()=>{});
  return [closed,asked];};
 assert.deepEqual(run(true,false,true,true),[0,0]);
 assert.deepEqual(run(false,true,true,true),[0,0]);
 assert.deepEqual(run(false,false,true,false),[0,1]);
 assert.deepEqual(run(false,false,true,true),[1,1]);
 assert.deepEqual(run(false,false,false,false),[1,0]);
 assert.match(chart,/draft.code!==baseline.current.code\|\|draft.name!==baseline.current.name\|\|draft.kind!==baseline.current.kind\|\|draft.active!==baseline.current.active/);
 assert.match(chart,/baseline.current=\{\.\.\.a\};setDraft\(\{\.\.\.a\}\)/);
 assert.match(chart,/if\(!canManage\|\|lock.current\|\|\(!draft&&!seed\)\)return/);
 assert.match(chart,/body:JSON.stringify\(draft\)/);
});
test('mapping close never posts or discards an active request',()=>{
 const code=mapping.slice(mapping.indexOf('const closeMapping='),mapping.indexOf('const headers='));
 const run=(locked,busy,codeValue,evidence,answer)=>{let closed=0,asked=0;
  new Function('lock','busy','code','evidence','window','setSelected','setCode','setEvidence','setError',code+'closeMapping();')({current:locked},busy,codeValue,evidence,{confirm(){asked++;return answer;}},()=>closed++,()=>{},()=>{},()=>{});
  return [closed,asked];};
 assert.deepEqual(run(true,false,'1000','doc',true),[0,0]);
 assert.deepEqual(run(false,false,'1000','',false),[0,1]);
 assert.deepEqual(run(false,false,'','doc',true),[1,1]);
 assert.deepEqual(run(false,false,'','',false),[1,0]);
 assert.match(mapping,/!selected\|\|!canManage\|\|lock.current\|\|!choices.some\(a=>a.code===code\)\|\|!evidence.trim\(\)/);
 assert.match(mapping,/Save this permanent account mapping/);
});
test('financial account transfer editor retains exact request and synchronous operation guards',()=>{
 assert.match(accounts,/if\(busy\|\|accountLock.current\|\|transferLock.current\|\|!mode\|\|pendingTransfer\)return/);
 assert.match(accounts,/accountLock.current=true;setBusy\(true\)/);
 assert.match(accounts,/localStorage.setItem\(transferKey,JSON.stringify\(request\)\)/);
 assert.match(accounts,/await submitTransfer\(request\)/);
 assert.match(accounts,/submitTransfer\(pendingTransfer\)/);
 assert.match(accounts,/\{mode&&!pendingTransfer&&<AccountingEditorModal/);
 assert.match(accounts,/if\(accountLock.current\|\|transferLock.current\|\|busy\|\|pendingTransfer\)return/);
 assert.match(accounts,/formDirty&&!window.confirm/);
 assert.match(accounts,/value>source.balance/);
 assert.match(accounts,/source.kind!=='Representative Cash'\|\|target.kind!=='Office Cash'/);
});

test('transfer recovery retires only an exact committed transfer response',async()=>{
 const source=accounts.slice(accounts.indexOf('async function submitTransfer('),accounts.indexOf('const headers=')).replace('request:TransferRequest','request');
 const request={requestId:'test-request',fromAccountId:'a',toAccountId:'b',amount:100,effectiveDate:'2026-12-10',note:''};
 const run=async(ok,data)=>{
  let removed=0,cleared=0,retired=0,message='',error='',busy=false;
  const lock={current:false};
  await new Function('transferLock','accountLock','busy','setBusy','setError','setMessage','fetch','headers','shopId','localStorage','transferKey','setPendingTransfer','setMode','setRevision','finishFinancialAccountDraft','request',source+'\nreturn submitTransfer(request);')(lock,{current:false},false,v=>{busy=v},v=>{error=v},v=>{message=v},async()=>({ok,json:async()=>data}),{},'shop-a',{removeItem(){removed++}},'saved',v=>{if(v===null)cleared++},()=>{},()=>{},()=>{retired++},request);
  return {removed,cleared,retired,message,error,busy,locked:lock.current};
 };
 for(const [ok,data] of [[true,{}],[true,{sourceId:'transfer-shop-b-test-request',replayed:false}],[true,{sourceId:'transfer-shop-a-test-request'}],[false,{sourceId:'transfer-shop-a-test-request',replayed:false}]]){
  const result=await run(ok,data);
  assert.equal(result.removed,0);assert.equal(result.cleared,0);assert.equal(result.retired,0);assert.ok(result.error);assert.equal(result.busy,false);assert.equal(result.locked,false);
 }
 for(const replayed of [false,true]){
  const result=await run(true,{sourceId:'transfer-shop-a-test-request',replayed});
  assert.equal(result.removed,1);assert.equal(result.cleared,1);assert.equal(result.retired,1);assert.equal(result.message,'Transfer confirmed.');assert.equal(result.error,'');
 }
});
