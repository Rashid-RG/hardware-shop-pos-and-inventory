import {IncomingTotal} from './CustomerCheques';
import {useWorkCopy} from './WorkRecovery';
import React, { useEffect, useState, useRef } from 'react';
import { reportDay } from '../utils/reporting';
import {AccountingEditorModal} from './AccountingEditorModal';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';

const kinds = ['Office Cash', 'Bank', 'Representative Cash', 'Settlement'] as const;
type TransferRequest = {requestId:string;fromAccountId:string;toAccountId:string;amount:number;effectiveDate:string;note:string;handover?:boolean};
type Account = {id:string;name:string;kind:typeof kinds[number];active:boolean;balance:number;supplierChequeCommitments?:number;balanceAfterChequeCommitments?:number};
const money = (n:number) => n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
const field = 'w-full rounded-lg border border-slate-300 p-2 text-sm';
const button = 'rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

export default function FinancialAccountsPanel({authToken,shopId,owner}:{authToken:string;shopId:string;owner?:string}){
  const [accounts,setAccounts]=useState<Account[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [mode,setMode]=useState<'create'|'opening'|'transfer'|'handover'|null>(null);
  const [name,setName]=useState('');
  const [kind,setKind]=useState<typeof kinds[number]>('Office Cash');
  const [accountId,setAccountId]=useState('');
  const [amount,setAmount]=useState('');
  const [date,setDate]=useState(reportDay(new Date()));
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const [toAccountId,setToAccountId]=useState('');
  const transferKey='ars:pending-transfer:'+JSON.stringify([owner||'',shopId]);
  const [pendingTransfer,setPendingTransfer]=useState<TransferRequest|null>(null);
  const [storageReady,setStorageReady]=useState(false);
  const finishFinancialAccountDraft=useWorkCopy('Financial account',!!mode,{name,kind,accountId,amount,date,note,toAccountId,mode},d=>{
    if(!storageReady||pendingTransfer||loading||!d.mode)return false;
    setMode(d.mode);
    setName(d.name);setKind(d.kind);setAccountId(d.accountId);
    setAmount(d.amount);setDate(d.date);setNote(d.note);
    setToAccountId(d.toAccountId);
  },!!pendingTransfer);

  const transferLock=useRef(false),accountLock=useRef(false);
  const openingAccount=useRef(''),openingDate=useRef('');
  const formDirty=!!mode&&(mode==='create'?!!name||kind!=='Office Cash':accountId!==openingAccount.current||!!toAccountId||!!amount||!!note||date!==openingDate.current);
  useWorkspaceBlocker(()=>accountLock.current||transferLock.current||busy||!!mode&&!pendingTransfer);
  const closeEditor=()=>{if(accountLock.current||transferLock.current||busy||pendingTransfer)return;if(formDirty&&!window.confirm('Discard unrecorded account details? No money or accounts will change.'))return;setMode(null);setError('');};
  useEffect(()=>{
    setMode(null);setPendingTransfer(null);setStorageReady(false);
    if(!owner)return;
    try{setPendingTransfer(JSON.parse(localStorage.getItem(transferKey)||'null'));setStorageReady(true);}
    catch{setError('Cannot read saved transfer requests. Check browser storage.');}
  },[transferKey,owner]);
  const eligible=accounts.filter(a=>a.active&&a.kind!=='Settlement');
  const bankAccounts=accounts.filter(a=>a.kind==='Bank');
  const commitmentDataReady=bankAccounts.every(a=>Number.isFinite(a.supplierChequeCommitments)&&Number.isFinite(a.balanceAfterChequeCommitments));
  const transferSource=eligible.find(a=>a.id===accountId);
  const handoverSources=eligible.filter(a=>a.kind==='Representative Cash');
  const handoverTargets=eligible.filter(a=>a.kind==='Office Cash');
  const isHandover=mode==='handover';
  const isTransfer=mode==='transfer'||isHandover;
  async function submitTransfer(request:TransferRequest){
    if(transferLock.current||accountLock.current||busy)return;
    transferLock.current=true;setBusy(true);setError('');setMessage('');
    try{
      const r=await fetch('/api/financial-transfers',{method:'POST',headers,body:JSON.stringify(request)});
      const data=await r.json();
      if(!r.ok||data?.sourceId!=='transfer-'+shopId+'-'+request.requestId||typeof data.replayed!=='boolean')throw Error(data?.error||'Transfer identity was not confirmed.');
      localStorage.removeItem(transferKey);finishFinancialAccountDraft();setPendingTransfer(null);setMode(null);
      setMessage('Transfer confirmed.');setRevision(x=>x+1);
    }catch(e){setError((e instanceof Error?e.message:'Unable to confirm transfer.')+' Review the saved request before retrying.');}
    finally{transferLock.current=false;setBusy(false);setMode(null);}
  }
  const headers={'Authorization':'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'};
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError('');setAccounts([]);
    fetch('/api/financial-accounts',{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId},signal:controller.signal,cache:'no-store'})
      .then(async r=>{const data=await r.json();if(!r.ok||!Array.isArray(data))throw Error(data.error||'Unable to load accounts.');return data as Account[];})
      .then(data=>{if(!controller.signal.aborted)setAccounts(data);})
      .catch(e=>{if(!controller.signal.aborted)setError(e.message||'Unable to load accounts.');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[authToken,shopId,revision]);
  function open(next:'create'|'opening'|'transfer'|'handover',id=''){
    if(accountLock.current||transferLock.current||busy||mode||pendingTransfer)return;
    openingAccount.current=id;openingDate.current=reportDay(new Date());
    setError('');setMessage('');setName('');setKind('Office Cash');setAccountId(id);setAmount('');setNote('');setDate(openingDate.current);setToAccountId('');setMode(next);
  }
  async function save(e:React.FormEvent){
    e.preventDefault();if(busy||accountLock.current||transferLock.current||!mode||pendingTransfer)return;
    if(isTransfer){
      if(!storageReady||pendingTransfer||transferLock.current)return;
      const source=eligible.find(a=>a.id===accountId);
      const target=eligible.find(a=>a.id===toAccountId);
      const value=Number(amount);
      if(!source||!target||source.id===target.id||!Number.isFinite(value)||value<=0||value>source.balance){setError('Select two different accounts and an amount within the recorded source balance.');return;}
      if(isHandover&&(source.kind!=='Representative Cash'||target.kind!=='Office Cash'||!note.trim()||note.trim().length>460)){setError('Select representative cash and office cash accounts, and enter a handover reference.');return;}
      const request={handover:isHandover,requestId:crypto.randomUUID(),fromAccountId:source.id,toAccountId:target.id,amount:value,effectiveDate:reportDay(new Date()),note};
      try{localStorage.setItem(transferKey,JSON.stringify(request));}catch{setError('Cannot safely preserve transfer request.');return;}
      setPendingTransfer(request);
      await submitTransfer(request);return;
    }
    const opening=mode==='opening';
    if(opening&&(!accountId||!amount.trim()||!Number.isFinite(Number(amount))||Number(amount)===0)){setError('Enter a nonzero opening amount.');return;}
    accountLock.current=true;setBusy(true);setError('');setMessage('');
    try{
      const url='/api/financial-accounts'+(opening?'/'+encodeURIComponent(accountId)+'/opening-balance':'');
      const r=await fetch(url,{method:'POST',headers,body:JSON.stringify(opening?{amount:Number(amount),effectiveDate:date,note}:{name:name.trim(),kind})});
      const data=await r.json();if(!r.ok)throw Error(data.error||'Unable to save.');
      finishFinancialAccountDraft();setMode(null);setMessage(opening?'Opening balance registered.':'Financial account created.');setRevision(x=>x+1);
    }catch(e){setError(e instanceof Error?e.message:'Unable to save. Refresh accounts before retrying.');}
    finally{accountLock.current=false;setBusy(false);}
  }
  return <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-semibold">Financial accounts</h3><p className="text-xs text-slate-500">Cash and bank accounts receive payments. Supplier cheque commitments are shown separately. Historical and unallocated collections may not be included.</p></div><div className="flex flex-wrap gap-2"><button type="button" className="rounded-lg border px-3 py-2 text-sm" disabled={loading||busy} onClick={()=>setRevision(x=>x+1)}>Refresh</button><button type="button" className={button} disabled={loading||busy||!!pendingTransfer} onClick={()=>open('create')}>New financial account</button><button type="button" className={button} disabled={loading||busy||!storageReady||!!pendingTransfer||eligible.length<2} onClick={()=>open('transfer')}>Transfer funds</button><button type="button" className={button} disabled={loading||busy||!storageReady||!!pendingTransfer||!handoverSources.length||!handoverTargets.length} onClick={()=>open('handover')}>Confirm cash handover</button></div></div>
    {!loading&&bankAccounts.length>0&&<div className="grid gap-2 sm:grid-cols-3"><div className="rounded-xl border bg-slate-50 p-3"><p className="text-xs text-slate-500">Recorded bank balances</p><strong className="text-lg">Rs. {money(bankAccounts.reduce((sum,a)=>sum+a.balance,0))}</strong></div><div className="rounded-xl border border-amber-200 bg-amber-50 p-3"><p className="text-xs text-amber-900">Outstanding supplier cheques</p><strong className="text-lg">{commitmentDataReady?'Rs. '+money(bankAccounts.reduce((sum,a)=>sum+(a.supplierChequeCommitments??0),0)):'Unavailable'}</strong></div><div className="rounded-xl border p-3"><p className="text-xs text-slate-500">After cheque commitments</p><strong className="text-lg">{commitmentDataReady?'Rs. '+money(bankAccounts.reduce((sum,a)=>sum+(a.balanceAfterChequeCommitments??0),0)):'Unavailable'}</strong></div>{bankAccounts.some(a=>(a.balanceAfterChequeCommitments??0)<0)&&<p role="alert" className="sm:col-span-3 rounded bg-rose-50 p-2 text-xs text-rose-800">One or more bank accounts have outstanding commitments exceeding recorded funds. Review each account individually.</p>}<p className="sm:col-span-3 text-xs text-slate-500">Commitments are informational, not reserved funds or a verified available bank balance.</p></div>}
    <IncomingTotal token={authToken} shop={shopId} revision={revision}/>
    {pendingTransfer&&<div role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm"><strong>Saved transfer awaiting confirmation</strong><p>Rs. {money(pendingTransfer.amount)} · {pendingTransfer.effectiveDate}</p><p>From: {accounts.find(a=>a.id===pendingTransfer.fromAccountId)?.name||pendingTransfer.fromAccountId} · To: {accounts.find(a=>a.id===pendingTransfer.toAccountId)?.name||pendingTransfer.toAccountId}</p><button type="button" disabled={busy} className={button} onClick={()=>void submitTransfer(pendingTransfer)}>Retry exact transfer</button></div>}
    {message&&<p role="status" className="text-sm text-emerald-700">{message}</p>}
    {error&&(!mode||pendingTransfer)&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {loading?<p className="text-sm">Loading financial accounts…</p>:<div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead className="bg-slate-50"><tr><th className="p-2">Account</th><th className="p-2">Type</th><th className="p-2 text-right">Ledger balance (Rs.)</th><th className="p-2 text-right">Cheque commitments</th><th className="p-2 text-right">After commitments</th><th className="p-2">Status</th><th className="p-2">Action</th></tr></thead><tbody>{accounts.map(a=><tr key={a.id} className="border-t"><td className="p-2 font-medium">{a.name}</td><td className="p-2">{a.kind}</td><td className="p-2 text-right tabular-nums">{money(a.balance)}</td><td className="p-2 text-right tabular-nums">{a.kind==='Bank'?(Number.isFinite(a.supplierChequeCommitments)?money(a.supplierChequeCommitments!):'Unavailable'):'—'}</td><td className={`p-2 text-right tabular-nums ${(a.balanceAfterChequeCommitments??0)<0?'font-bold text-rose-700':''}`}>{a.kind==='Bank'?(Number.isFinite(a.balanceAfterChequeCommitments)?money(a.balanceAfterChequeCommitments!):'Unavailable'):'—'}</td><td className="p-2">{a.active?'Active':'Inactive'}</td><td className="p-2">{a.active&&a.balance===0&&<button type="button" className="rounded border px-2 py-1" disabled={busy||!!pendingTransfer} onClick={()=>open('opening',a.id)}>Opening balance</button>}</td></tr>)}</tbody></table>{!accounts.length&&!error&&<p className="p-4 text-sm text-slate-500">No accounts yet. Create an office cash or bank account to begin.</p>}</div>}
    {mode&&!pendingTransfer&&<AccountingEditorModal title={mode==='create'?'New financial account':isHandover?'Confirm representative cash handover':isTransfer?'Transfer funds':'Register opening balance'} subtitle={isTransfer?'Review the source, destination and amount before recording.':'Review account details before saving.'} closeLabel="Close financial account editor" busy={busy} onClose={closeEditor}><form onSubmit={save} className="min-h-0 flex flex-1 flex-col"><fieldset disabled={busy} className="min-w-0 min-h-0 flex-1 overflow-y-auto p-4 space-y-3">
      {isTransfer?<><label className="block text-sm">From account<select required className={field} value={accountId} onChange={e=>{setAccountId(e.target.value);setToAccountId('');}}><option value="">Select source</option>{(isHandover?handoverSources:eligible).map(a=><option key={a.id} value={a.id}>{a.name} · Rs. {money(a.balance)}</option>)}</select></label>{transferSource?.kind==='Bank'&&<p className="rounded bg-amber-50 p-2 text-xs text-amber-900">After outstanding cheques: {Number.isFinite(transferSource.balanceAfterChequeCommitments)?'Rs. '+money(transferSource.balanceAfterChequeCommitments!):'Unavailable'}. Review commitments before transferring funds.</p>}<label className="block text-sm">To account<select required className={field} value={toAccountId} onChange={e=>setToAccountId(e.target.value)}><option value="">Select destination</option>{(isHandover?handoverTargets:eligible).filter(a=>a.id!==accountId).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label className="block text-sm">Amount (LKR)<input required type="number" min="0.01" step="0.01" className={field} value={amount} onChange={e=>setAmount(e.target.value)}/></label><label className="block text-sm">{isHandover?'Handover reference / confirmation note *':'Reference / note'}<textarea required={isHandover} maxLength={isHandover?460:500} className={field} value={note} onChange={e=>setNote(e.target.value)}/></label><p className="text-xs text-slate-500">Today's business date: {reportDay(new Date())}. {isHandover?'Confirm only after physically receiving and counting the cash.':'This moves funds; it does not create income or expense.'}</p></>:mode==='create'?<><label className="block text-sm">Account name<input autoFocus required maxLength={120} className={field} value={name} onChange={e=>setName(e.target.value)} /></label><label className="block text-sm">Account type<select className={field} value={kind} onChange={e=>setKind(e.target.value as typeof kind)}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label></>:<><p className="text-sm">{accounts.find(a=>a.id===accountId)?.name}</p><p className="text-xs text-slate-500">Only accounts without previous movements can register an opening balance. A zero starting balance needs no entry.</p><label className="block text-sm">Opening amount (LKR)<input autoFocus required type="number" step="0.01" className={field} value={amount} onChange={e=>setAmount(e.target.value)}/></label><label className="block text-sm">Effective date<input required type="date" max={reportDay(new Date())} className={field} value={date} onChange={e=>setDate(e.target.value)}/></label><label className="block text-sm">Note<textarea className={field} maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label></>}
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      </fieldset><footer className="shrink-0 flex justify-end gap-2 border-t bg-white p-4"><button type="button" disabled={busy} className="rounded border px-4 py-2 text-sm" onClick={closeEditor}>Cancel</button><button type="submit" disabled={busy||(isTransfer&&!!pendingTransfer)} className={button}>{busy?'Saving…':isHandover?'Confirm receipt of cash':'Save'}</button></footer>
    </form></AccountingEditorModal>}
  </section>;
}
