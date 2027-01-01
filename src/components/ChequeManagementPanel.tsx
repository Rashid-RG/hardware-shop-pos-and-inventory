import {useTask} from './WorkflowLinks';
import {AccountingEditorModal} from './AccountingEditorModal';
import {matchesChequeRequest,savedChequeId,type ChequeRecord} from '../utils/chequeRequest';
import {useWorkCopy} from './WorkRecovery';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import { EditorDialogFrame } from './EditorDialogFrame';
import { ConfirmationDialog, useConfirmationDialog } from './ConfirmationDialog';
import { createPortal } from 'react-dom';
import React, {useEffect,useState,useRef} from 'react';
import {reportDay} from '../utils/reporting';
import type {Customer,SalesTransaction} from '../types';
type HistoricalBill={id:string;customer_id:string;bill_number:string;outstanding:number;status:string};
type Cheque={historicalBillId?:string;historicalBillNumber?:string;id:string;customerId:string;customerName:string;invoiceId?:string;chequeNumber:string;issuingBank:string;drawerName:string;amount:number;receivedDate:string;dueDate:string;status:string;depositAccountId?:string;refundedAmount?:number|null;refundDate?:string;refundReviewRequired?:boolean;clearanceReviewRequired?:boolean};
type Bank={id:string;name:string;kind:string;active:boolean};
type Saved={path:string;body:Record<string,unknown>;label:string};
const money=(n:number)=>n.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
const field='block w-full min-w-0 max-w-full rounded-lg border border-slate-300 bg-white p-2 text-sm font-normal text-slate-900';
const label='block min-w-0 text-xs font-semibold text-slate-700 [&>input]:mt-1 [&>select]:mt-1 [&>textarea]:mt-1';
const primary='rounded-lg bg-amber-400 px-4 py-2 font-bold text-slate-900 hover:bg-amber-300 disabled:opacity-50';
const actionLabel=(s:string)=>s==='Deposited'?'Deposit':s==='Cleared'?'Confirm clearance':s==='Cancelled'?'Cancel cheque':s==='Returned'?'Return cheque':s==='Bounced'?'Mark bounced':'Cheque details';
const statusStyle=(s:string)=>s==='Cleared'?'bg-emerald-50 text-emerald-800':s==='Deposited'?'bg-blue-50 text-blue-800':
  s==='Received'?'bg-amber-50 text-amber-900':s==='Bounced'?'bg-rose-50 text-rose-800':'bg-slate-100 text-slate-700';
const btn='rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
export type QuickCheque={customerId?:string;invoiceId?:string;amount?:string;received?:string;note?:string;onClose:(result:'cancel'|'saved'|'review')=>void};
export default function ChequeManagementPanel({authToken,shopId,owner,customers,transactions,onRefresh,quick}:{quick?:QuickCheque;authToken:string;shopId:string;owner?:string;customers:Customer[];transactions:SalesTransaction[];onRefresh?:()=>Promise<void>}){
  const [rows,setRows]=useState<Cheque[]>([]);
  const [historical,setHistorical]=useState<HistoricalBill[]>([]);
  const [banks,setBanks]=useState<Bank[]>([]);
  const [loadFailed,setLoadFailed]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
   useWorkspaceBlocker(()=>lock.current||busy);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [version,setVersion]=useState(0);
  const [filter,setFilter]=useState('All');
  const [search,setSearch]=useState('');
 const registerRequest=useTask();
 useEffect(()=>{
   if(registerRequest?.task==='incoming'){setSearch(registerRequest.reference||'');setFilter(registerRequest.status||'All');}
 },[registerRequest]);
  const [mode,setMode]=useState('');
  const [selected,setSelected]=useState<Cheque|null>(null);
  const [customerId,setCustomerId]=useState('');
  const [invoiceId,setInvoiceId]=useState('');
  const [number,setNumber]=useState('');
  const [bank,setBank]=useState('');
  const [drawer,setDrawer]=useState('');
  const [amount,setAmount]=useState('');
  const [received,setReceived]=useState(reportDay(new Date()));
  const [due,setDue]=useState(reportDay(new Date()));
  const [date,setDate]=useState(reportDay(new Date()));
  const [deposit,setDeposit]=useState('');
  const [note,setNote]=useState('');
  const [pending,setPending]=useState<Saved|null>(null);
  const [ready,setReady]=useState(false);
  const finishCustomerChequeDraft=useWorkCopy('Customer cheque',!!mode,{customerId,invoiceId,number,bank,drawer,amount,received,due,date,deposit,note,mode,selectedId:selected?.id},d=>{
    if(quick||!ready||pending||loading||loadFailed)return false;
    const row=rows.find(x=>x.id===d.selectedId);if(d.selectedId&&!row)return false;setSelected(row||null);setMode(d.mode);
    setCustomerId(d.customerId);setInvoiceId(d.invoiceId);setNumber(d.number);
    setBank(d.bank);setDrawer(d.drawer);setAmount(d.amount);
    setReceived(d.received);setDue(d.due);setDate(d.date);
    setDeposit(d.deposit);setNote(d.note);
  },!!pending);

  const storageKey='ars:pending-cheque:'+JSON.stringify([owner||'',shopId]);
  const today=reportDay(new Date());
 const discard=useConfirmationDialog();
 const initialDate=useRef('');
 const draftDirty=!!mode&&(mode==='Register'?!!(customerId||invoiceId||number||bank||drawer||amount||received!==initialDate.current||due!==initialDate.current||note):!!(date!==initialDate.current||deposit||note));
 async function closeEditor(){
  if(!mode||busy||lock.current||pending||discard.request)return;
  if(draftDirty&&!await discard.ask({title:'Discard unrecorded cheque details?',message:'No cheque operation will be submitted. Keep editing to review and explicitly confirm the operation, or discard these unrecorded details.',confirmLabel:'Discard draft',destructive:true}))return;
  if(lock.current)return;
  finishCustomerChequeDraft();setMode('');setSelected(null);quick?.onClose('cancel');
 }
 useEffect(()=>{
  if(!mode||busy||pending||discard.request)return;
  const keydown=(event:KeyboardEvent)=>{
   if(event.key!=='Escape'||event.defaultPrevented)return;
   if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;
   event.preventDefault();void closeEditor();
  };
  document.addEventListener('keydown',keydown);return ()=>document.removeEventListener('keydown',keydown);
 });
  const headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'};
  useEffect(()=>{
    setReady(false);setMode('');setPending(null);
    setHistory(null);setMessage('');setError('');if(!owner)return;
    try{const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved&&!savedChequeId(saved))throw Error();setPending(saved);setReady(true);}
    catch{setError('Cannot read saved cheque request. Check browser storage.');}
  },[storageKey,owner]);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setLoadFailed(false);setRows([]);setBanks([]);setHistorical([]);
    const load=async(path:string)=>{
      const r=await fetch(path,{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId},cache:'no-store',signal:controller.signal});
      const data=await r.json();if(!r.ok||!Array.isArray(data))throw Error(data.error||'Unable to load cheque data.');return data;
    };
    Promise.all([load('/api/customer-cheques'),load('/api/financial-accounts'),load('/api/historical-receivables')]).then(([c,b,h])=>{if(!controller.signal.aborted){setRows(c);setHistorical(h);setBanks(b.filter((a:Bank)=>a.active&&a.kind==='Bank'));}}).catch(e=>{if(!controller.signal.aborted)setLoadFailed(true);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[authToken,shopId,version]);
  const eligible=customers.filter(c=>c.shopId===shopId&&Number(c.creditBalance||0)>0);
  const invoices=transactions.filter(t=>t.shopId===shopId&&t.customerId===customerId&&t.paymentMethod==='Credit Account'&&t.status==='Completed'&&t.paymentStatus!=='PAID');
  const historicalOptions=historical.filter(h=>h.customer_id===customerId&&h.status==='Active'&&h.outstanding>0);
  const reasonRequired=['Bounced','Cancelled','Returned'].includes(mode);
  const invoiceNumbers=new Map(transactions.filter(t=>t.shopId===shopId).map(t=>[t.id,t]));
  const reference=(c:Cheque)=>{
    const tx=c.invoiceId?invoiceNumbers.get(c.invoiceId):undefined;
    if(c.historicalBillNumber)return 'Historical · '+c.historicalBillNumber;
    if(c.historicalBillId)return 'Historical bill';
    if(!c.invoiceId)return 'Customer account';
    return tx&&tx.customerId===c.customerId?tx.invoiceNumber:'Invoice unavailable';
  };
  const toggle=(value:string)=>setFilter(previous=>previous===value?'All':value);
  const visible=rows.filter(c=>{
    const matches=filter==='All'||c.status===filter
      ||(filter==='Due now'&&c.status==='Received'&&c.dueDate<=today)
      ||(filter==='Post-dated'&&c.status==='Received'&&c.dueDate>today)
      ||(filter==='Refunded collections'&&Number(c.refundedAmount)>0)
      ||(filter==='Refund review'&&c.refundReviewRequired)
      ||(filter==='Clearance review'&&c.clearanceReviewRequired);
    return matches&&[c.customerName,c.chequeNumber,c.issuingBank,c.drawerName,reference(c)].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  });
  const clearedRefundTotal=rows.reduce((n,c)=>n+(c.refundReviewRequired?0:Number(c.refundedAmount||0)),0);
  const refundReviewCount=rows.filter(c=>c.refundReviewRequired).length;
  const clearanceReviewCount=rows.filter(c=>c.clearanceReviewRequired).length;
  const dueNow=rows.filter(c=>c.status==='Received'&&c.dueDate<=today);
  const postDated=rows.filter(c=>c.status==='Received'&&c.dueDate>today);
  const validAmount=Number.isFinite(Number(amount))&&Number(amount)>0&&Number.isSafeInteger(Math.round(Number(amount)*100))&&Math.abs(Number(amount)*100-Math.round(Number(amount)*100))<1e-6;
  const formIssue=mode==='Register'?(
    !eligible.length?'No customers with an outstanding balance.':
    !eligible.some(c=>c.id===customerId)?'Select a customer with outstanding credit.':
    invoiceId&&!invoices.some(t=>t.id===invoiceId)&&!historicalOptions.some(h=>'historical:'+h.id===invoiceId)?'Select an eligible invoice.':
    !number.trim()?'Enter the cheque number.':!bank.trim()?'Enter the issuing bank.':!drawer.trim()?'Enter the drawer name.':
    !validAmount?'Enter an amount above zero with up to two decimals.':
    Number(amount)>999999999999.99?'The cheque amount exceeds the supported maximum.':
    !received||received>today?'Choose today or an earlier received date.':!due?'Enter the cheque date.':due<received?'Cheque date cannot precede receipt.':''
  ):(
    !selected?'Select a cheque.':
    !date||date>today||date<selected.receivedDate?'Choose a date between receipt and today.':
    mode==='Deposited'&&!banks.length?'Add an active bank account in Cash & banking → Financial accounts.':
    mode==='Deposited'&&!banks.some(b=>b.id===deposit)?'Select the receiving bank account.':
    mode==='Deposited'&&date<selected.dueDate?'Choose a date on or after the cheque date.':
    reasonRequired&&!note.trim()?'Enter the reason for this action.':''
  );
  function open(action:string,cheque:Cheque|null=null){
    if(mode||busy||lock.current||pending||!ready||discard.request)return;
    initialDate.current=today;
    setMode(action);setSelected(cheque);setError('');setMessage('');setCustomerId('');setInvoiceId('');setNumber('');setBank('');setDrawer('');setAmount('');setReceived(today);setDue(today);setDate(today);setDeposit('');setNote('');
  }
  const opened=useRef(false);
  useEffect(()=>{
    if(!quick||opened.current||!ready||loading||loadFailed||pending||mode||busy)return;
    opened.current=true;
    open('Register');
    const customer=eligible.find(c=>c.id===quick.customerId);
    setCustomerId(quick.customerId||'');
    setDrawer(customer?.name||'');
    setInvoiceId(quick.invoiceId||'');
    setAmount(quick.amount||'');
    setNote(quick.note||'');
    if(quick.received)setReceived(quick.received);
  },[quick,ready,loading,loadFailed,pending,mode,busy]);
  const [history,setHistory]=useState<{scope:string;row:ChequeRecord}|null>(null);
  const scopeKey=JSON.stringify([storageKey,authToken]);
  const live=useRef(scopeKey);live.current=scopeKey;
  const record=history?.scope===scopeKey?history.row:null;
  async function inspect(id:string|null,saved?:Saved){
    if(lock.current||busy||mode)return;
    if(!id){setError('Cannot identify this request. Keep the original details for review.');return;}
    lock.current=true;setBusy(true);setError('');setMessage('');
    try{
      const r=await fetch('/api/customer-cheques/'+encodeURIComponent(id)+'/history',{headers,cache:'no-store'});
      if(!r.ok)throw Error('No matching history confirmed. Refresh the register before retrying the same request.');
      const row:ChequeRecord=await r.json();
      if(live.current!==scopeKey)return;
      if(row.id!==id||row.shopId!==shopId||!Array.isArray(row.events))throw Error('Cheque history unavailable. Refresh the register.');
      if(saved){
        const original=localStorage.getItem(storageKey);
        if(!matchesChequeRequest(saved,row,shopId)||original!==JSON.stringify(saved)){
          throw Error('No exact match confirmed. Keep the saved request and check the register before retrying.');
        }
        localStorage.removeItem(storageKey);
        finishCustomerChequeDraft();setPending(null);setMode('');setVersion(v=>v+1);
        setMessage(saved.label+' verified in history. No new entry created.');
        if(onRefresh)try{await onRefresh();}catch{setMessage('Event confirmed. Refresh customer balances before another collection.');}
      }
      if(live.current===scopeKey)setHistory({scope:scopeKey,row});
    }catch(e){if(live.current===scopeKey)setError(e instanceof Error?e.message:'Unable to verify the cheque.');}
    finally{lock.current=false;setBusy(false);}
  }
  async function send(saved:Saved){
    if(lock.current||!savedChequeId(saved))return;
    lock.current=true;setBusy(true);setError('');setMessage('');
    try{
      const r=await fetch(saved.path,{method:'POST',headers,body:JSON.stringify(saved.body)});
      const data=await r.json();
      if(live.current!==scopeKey)return;
      const sameRequest=localStorage.getItem(storageKey)===JSON.stringify(saved);
      if(!r.ok){
        if(!pending&&sameRequest&&(r.status===400||r.status===403||r.status===404||r.status===409)){localStorage.removeItem(storageKey);setPending(null);}
        throw Error(data.error||'Unable to confirm cheque operation.');
      }
      if(!sameRequest||data.id!==savedChequeId(saved)||saved.path.endsWith('/clear')&&data.status!=='Cleared')throw Error('Check the original request before retrying.');
      localStorage.removeItem(storageKey);finishCustomerChequeDraft();setPending(null);setMode('');setMessage(saved.label+' confirmed.');quick?.onClose('saved');setFilter('All');setSearch('');setVersion(v=>v+1);
      if(onRefresh)try{await onRefresh();}catch{setMessage(saved.label+' confirmed. Refresh customer records before further collections.');}
    }catch(e){setError(e instanceof Error?e.message:'Unable to confirm operation. Check the saved request.');}
    finally{lock.current=false;setBusy(false);}
  }
  async function save(e:React.FormEvent){
    e.preventDefault();if(!ready||pending||busy||lock.current||discard.request)return;if(formIssue){setError(formIssue);return;}if(mode==='Cleared'&&!window.confirm('Confirm actual bank clearance? This records customer payment and bank funds.'))return;
    const requestId=crypto.randomUUID();
    let saved:Saved;
    if(mode==='Register'){
      if(!eligible.some(c=>c.id===customerId)||!Number.isFinite(Number(amount))||Number(amount)<=0)return setError('Select a customer and positive amount.');
      saved={path:'/api/customer-cheques',label:'Cheque registration',body:{requestId,customerId,invoiceId:invoiceId.startsWith('historical:')?undefined:invoiceId||undefined,historicalBillId:invoiceId.startsWith('historical:')?invoiceId.slice(11):undefined,chequeNumber:number.trim(),issuingBank:bank.trim(),drawerName:drawer.trim(),amount:Number(amount),receivedDate:received,dueDate:due,note}};
    }else{
      if(!selected)return;
      const base='/api/customer-cheques/'+encodeURIComponent(selected.id);
      saved=mode==='Cleared'?{path:base+'/clear',label:'Cheque clearance',body:{requestId,effectiveDate:date}}:{path:base+'/status',label:mode,body:{requestId,nextStatus:mode,effectiveDate:date,depositAccountId:mode==='Deposited'?deposit:undefined,note}};
    }
    try{localStorage.setItem(storageKey,JSON.stringify(saved));}catch{return setError('Cannot safely preserve cheque request.');}
    setPending(saved);await send(saved);
  }
  return <section className="space-y-3 rounded-xl border bg-white p-4 text-sm text-slate-900">
    {quick?((pending||!mode)&&createPortal(
      <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/40 p-4">
        <div role="dialog" aria-modal="true" aria-label="Cheque registration" className="max-w-md rounded-xl bg-white p-5 text-slate-900 shadow-xl">
          <p role="status">{busy?'Registering cheque…':pending?'Check the saved request in Accounting → Cash & banking → Customer cheques before recording another payment.':loadFailed?'Could not load the cheque register.':error||'Opening cheque register…'}</p>
          {pending&&error&&<p role="alert">{error}</p>}
          <button type="button" className={btn+' mt-3'} disabled={busy} onClick={()=>quick.onClose(pending?'review':'cancel')}>Back</button>
        </div>
      </div>,document.body)):<>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-lg font-bold">Customer cheques</h3>
        <p className="text-xs text-slate-600">Pending cheques leave customer and bank balances unchanged until clearance.</p>
      </div>
      <div className="flex gap-2">
        <button type="button" className="rounded-lg border px-3 py-2 font-semibold" disabled={busy||loading} onClick={()=>setVersion(v=>v+1)}>Refresh</button>
        <button type="button" className={primary} disabled={!ready||busy||loading||!!pending||loadFailed} onClick={()=>open('Register')}>Register cheque</button>
      </div>
    </div>
    {pending&&<div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm"><p>Unconfirmed request · {pending.label}. Check the saved request before retrying.</p>
      <button type="button" className="mr-2 rounded-lg border bg-white px-3 py-2 font-semibold" disabled={busy} onClick={()=>void inspect(savedChequeId(pending),pending)}>Check saved request</button><button type="button" className={btn} disabled={busy} onClick={()=>void send(pending)}>Retry exact request</button></div>}
    {message&&<p role="status" className="text-emerald-700">{message}</p>}
    {error&&(!mode||!!pending)&&<p role="alert" className="text-red-700">{error}</p>}
    {loading?<p role="status">Loading cheque register…</p>:loadFailed?<p role="alert">Cheque register unavailable. Refresh to check the latest balances.</p>:<>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {['Received','Deposited','Cleared','Bounced'].map(s=>{
          const group=rows.filter(c=>c.status===s);
          return <button type="button" key={s} aria-pressed={filter===s} onClick={()=>toggle(s)}
            className={'min-w-0 rounded-xl border px-3 py-2 text-left '+(filter===s?'border-[#182a45] bg-[#182a45] text-white':'border-slate-200 hover:bg-slate-50')}>
            <span className="flex items-center justify-between gap-1 text-xs font-semibold">
              <span>{s==='Cleared'?'Cleared (gross)':s}</span><span className="rounded-full bg-slate-100 px-2 text-slate-700">{group.length}</span>
            </span>
            <strong className="block break-words text-lg tabular-nums">Rs. {money(group.reduce((n,c)=>n+c.amount,0))}</strong>
          </button>;
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {[{title:'Due now',group:dueNow},{title:'Post-dated',group:postDated}].map(({title,group})=>
          <button key={title} type="button" aria-pressed={filter===title} onClick={()=>toggle(title)}
            className={'rounded-lg border px-3 py-2 font-semibold '+(filter===title?'bg-[#182a45] text-white':title==='Due now'&&group.length?'border-amber-300 bg-amber-50 text-amber-900':'text-slate-700')}>
            {title} ({group.length}) · Rs. {money(group.reduce((n,c)=>n+c.amount,0))}
          </button>)}
        {clearedRefundTotal>0&&<button type="button" onClick={()=>toggle('Refunded collections')} className="rounded-lg border px-3 py-2">Refunded · Rs. {money(clearedRefundTotal)}</button>}
        {refundReviewCount>0&&<button type="button" onClick={()=>toggle('Refund review')} className="rounded-lg border border-amber-300 px-3 py-2 text-amber-900">Refund reconciliation required · {refundReviewCount}</button>}
        {clearanceReviewCount>0&&<button type="button" onClick={()=>toggle('Clearance review')} className="rounded-lg border border-amber-300 px-3 py-2 text-amber-900">Clearance reconciliation required · {clearanceReviewCount}</button>}
        <span className="ml-auto text-slate-600">{visible.length} of {rows.length} cheques</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search cheques" className={field+' flex-1 basis-60'} placeholder="Customer, invoice, cheque or bank" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="Cheque status" className={field+' sm:max-w-52'} value={filter} onChange={e=>setFilter(e.target.value)}>
          {['All','Due now','Post-dated','Received','Deposited','Cleared','Bounced','Cancelled','Returned','Refunded collections','Refund review','Clearance review'].map(s=><option key={s} value={s}>{s==='All'?'All statuses':s}</option>)}
        </select>
        <button type="button" disabled={!search&&filter==='All'} onClick={()=>{setFilter('All');setSearch('');}} className="rounded-lg border px-3 py-2 font-semibold disabled:opacity-50">Clear filters</button>
      </div>
      {visible.length?<div className="max-h-[52dvh] overflow-auto overscroll-contain rounded-lg border" role="region" aria-label="Customer cheque register" tabIndex={0}>
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="sticky top-0 z-10 bg-[#182a45] text-xs text-white"><tr>
            {['Customer / invoice','Cheque / bank','Due date','Amount (LKR)','Status','Actions'].map(h=>
              <th scope="col" className={'p-3 '+(h==='Amount (LKR)'?'text-right':'')} key={h}>{h}</th>)}
          </tr></thead>
          <tbody>{visible.map(c=><tr key={c.id} className="border-t align-top hover:bg-slate-50">
            <td className="max-w-52 break-words p-3"><strong>{c.customerName}</strong><div className="text-xs text-slate-600">{reference(c)}</div></td>
            <td className="max-w-44 break-words p-3">{c.chequeNumber}<div className="text-xs text-slate-600">{c.issuingBank}</div></td>
            <td className="whitespace-nowrap p-3">{c.dueDate}</td>
            <td className="whitespace-nowrap p-3 text-right font-bold tabular-nums">{money(c.amount)}</td>
            <td className="p-3"><span className={'inline-block rounded-full px-2 py-1 text-xs font-semibold '+statusStyle(c.status)}>
              {c.status}{c.status==='Received'&&(c.dueDate>today?' · Post-dated':' · Due now')}</span>
              {c.clearanceReviewRequired&&<div className="text-xs text-amber-800">Clearance evidence requires reconciliation</div>}
              {c.refundReviewRequired?<div className="text-xs text-amber-800">Refund requires reconciliation</div>:Number(c.refundedAmount)>0?<div className="text-xs text-slate-600">Funds refunded · Rs. {money(Number(c.refundedAmount))} · {c.refundDate}</div>:null}
            </td>
            <td className="p-3"><div className="flex flex-wrap gap-1">
              <button type="button" disabled={busy} onClick={()=>void inspect(c.id)} className="rounded-lg border bg-white px-2 py-1 text-xs font-semibold">History</button>
              {(c.status==='Received'?(c.dueDate<=today?['Deposited','Cancelled','Returned']:['Cancelled','Returned']):c.status==='Deposited'?['Cleared','Bounced','Returned']:[]).map(s=>
                <button key={s} type="button" disabled={!ready||busy||!!pending} className={'rounded-lg border px-2 py-1 text-xs font-semibold '+(s==='Deposited'||s==='Cleared'?'bg-[#182a45] text-white':'bg-white')} onClick={()=>open(s,c)}>{actionLabel(s)}</button>)}
            </div></td>
          </tr>)}</tbody>
        </table>
      </div>:<p className="rounded-lg border border-dashed bg-slate-50 p-5 text-center text-slate-600">{rows.length?'No cheques match these filters.':'No customer cheques recorded yet.'}</p>}
    </>}
    {record&&<AccountingEditorModal title={'Cheque '+record.chequeNumber} subtitle={record.issuingBank+' · Rs. '+money(record.amount)} closeLabel="Close cheque history" onClose={()=>setHistory(null)}>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Cheque history</h3>
          <span className={'rounded-full px-3 py-1 font-semibold '+statusStyle(record.status)}>{record.status}</span>
        </div>
        <p className="my-2 text-slate-600">Due {record.dueDate} · {record.bankName||'No receiving bank recorded'}</p>
        {record.status==='Cleared'&&!record.verifiedClearance&&<p role="alert" className="rounded bg-amber-50 p-2">Check the payment and bank records before relying on this clearance.</p>}
        <ol>{record.events.map(e=><li className="border-t py-3" key={e.id}>
          <div className="flex flex-wrap justify-between gap-1"><strong>{e.status}</strong><time>{e.day}</time></div>
          <p className="break-all text-xs text-slate-600">{e.actor}</p>
          {e.note&&<p className="break-words">{e.note}</p>}
        </li>)}</ol>
        {!record.events.length&&<p>No events found. Check the original record.</p>}
        {record.paymentId&&<p className="break-all bg-slate-50 p-2 text-xs">Payment reference · {record.paymentId}</p>}
      </div>
    </AccountingEditorModal>}
    </>}
    {discard.request&&<ConfirmationDialog request={discard.request} onDecision={discard.settle}/>}
    {mode&&!pending&&createPortal(
      <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/40 p-3">
        <EditorDialogFrame compact={mode!=='Register'} title={mode==='Register'?'Register customer cheque':actionLabel(mode)}
          subtitle={mode==='Register'?'The outstanding balance changes only after bank clearance.':'Check the cheque and effective date before confirming.'}
          section="Customer cheques" closeLabel="Close cheque editor" busy={busy} onClose={()=>void closeEditor()}>
          <form className="flex min-h-0 flex-1 flex-col text-sm" onChange={()=>{if(error)setError('');}} onSubmit={save}>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4" style={{scrollbarGutter:'stable'}}>
              <fieldset disabled={busy||!!pending} className="min-w-0 space-y-3">
                {mode==='Register'?<>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className={label}>Customer
                      <select required disabled={!!quick?.customerId} className={field} value={customerId} onChange={e=>{setCustomerId(e.target.value);setInvoiceId('');}}>
                        <option value="">Select customer</option>
                        {eligible.map(c=><option key={c.id} value={c.id}>{c.name} · Rs. {money(Number(c.creditBalance||0))} outstanding</option>)}
                      </select>
                    </label>
                    <label className={label}>Invoice or account
                      <select disabled={!customerId||!!quick?.invoiceId} className={field} value={invoiceId} onChange={e=>setInvoiceId(e.target.value)}>
                        <option value="">Customer account (unallocated)</option>
                        {invoices.map(t=><option key={t.id} value={t.id}>{t.invoiceNumber}</option>)}
                        {historicalOptions.map(h=><option key={'historical:'+h.id} value={'historical:'+h.id}>Historical {h.bill_number} · Rs. {money(h.outstanding)}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                    <label className={label}>Cheque number
                      <input required maxLength={80} className={field} value={number} onChange={e=>setNumber(e.target.value)}/>
                    </label>
                    <label className={label}>Issuing bank
                      <input required maxLength={120} className={field} value={bank} onChange={e=>setBank(e.target.value)}/>
                    </label>
                    <label className={label}>Drawer name
                      <input required maxLength={160} className={field} value={drawer} onChange={e=>setDrawer(e.target.value)}/>
                    </label>
                    <label className={label}>Amount (LKR)
                      <input required type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="0.00"
                        className={field+' text-right tabular-nums'} value={amount} onChange={e=>setAmount(e.target.value)}/>
                    </label>
                    <label className={label}>Received date
                      <input required type="date" max={today} className={field} value={received} onChange={e=>setReceived(e.target.value)}/>
                    </label>
                    <label className={label}>Due date (cheque date)
                      <input required type="date" min={received} className={field} value={due} onChange={e=>setDue(e.target.value)}/>
                    </label>
                  </div>
                </>:<>
                  <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 p-3">
                    <div className="min-w-0 break-words"><strong>{selected?.customerName} · {selected?.chequeNumber}</strong>
                      <p className="text-xs text-slate-600">{selected?.issuingBank} · Due {selected?.dueDate}</p></div>
                    <strong className="tabular-nums">Rs. {money(selected?.amount||0)}</strong>
                  </div>
                  <label className={label}>Effective date
                    <input required type="date" max={today} className={field} value={date} onChange={e=>setDate(e.target.value)}/>
                  </label>
                  {mode==='Deposited'&&<label className={label}>Receiving bank account
                    <select required className={field} value={deposit} onChange={e=>setDeposit(e.target.value)}>
                      <option value="">Select bank account</option>
                      {banks.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </label>}
                  {mode==='Cleared'&&<p className="rounded-lg bg-amber-50 p-3 text-amber-900">Confirm only after the bank clears this cheque. This records the payment and increases the bank balance.</p>}
                </>}
                {mode!=='Cleared'&&<label className={label}>{reasonRequired?'Reason (required)':'Note (optional)'}
                  <textarea rows={reasonRequired?2:1} required={reasonRequired} maxLength={500} className={field+' resize-y'} value={note} onChange={e=>setNote(e.target.value)}/>
                </label>}
              </fieldset>
            </div>
            <footer className="shrink-0 border-t border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-end gap-2">
              <div className="mr-auto min-w-0 flex-1 basis-48 text-xs">
                <p id="cheque-feedback" role="status" className={formIssue?'font-semibold text-amber-900':'text-slate-600'}>
                  {formIssue||(mode==='Register'&&validAmount?'Rs. '+money(Number(amount))+' · '+(due>today?'Post-dated':'Due now'):(draftDirty?'Unrecorded cheque details':'Review details before saving'))}
                </p>
                {error&&<p role="alert" className="max-h-[12dvh] overflow-auto break-words text-red-700">{error}</p>}
              </div>
              <button type="button" disabled={busy} className="rounded-lg border bg-white px-3 py-2" onClick={()=>void closeEditor()}>Close</button>
              <button type="submit" aria-describedby="cheque-feedback" disabled={busy||!!pending||!ready||!!formIssue} className={primary}>
                {busy?'Saving…':mode==='Register'?'Save cheque':mode==='Cleared'?'Confirm bank clearance':actionLabel(mode)}
              </button>
            </footer>
          </form>
        </EditorDialogFrame>
      </div>,document.body)}
  </section>;
}
