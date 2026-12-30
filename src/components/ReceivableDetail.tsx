import React,{useEffect,useState} from 'react';
import {AccountingEditorModal} from './AccountingEditorModal';
import {matchesSnapshot,rupees,status,type Activity,type Receivable} from '../utils/receivableRegister';

export function InvoiceStatus({invoice}:{invoice:Receivable}){
 const label=status(invoice);
 const palette={
  'Fully paid':'bg-emerald-50 text-emerald-800','Partially paid':'bg-amber-50 text-amber-900',
  Unpaid:'bg-rose-50 text-rose-800',Returned:'bg-indigo-50 text-indigo-800',
  'Paid + return':'bg-teal-50 text-teal-800',Review:'bg-orange-100 text-orange-900'
 };
 return <span className={'inline-block rounded-lg px-2 py-1 text-xs font-semibold '+palette[label]}>{label}</span>;
}
export function ReceivableDetail({invoice:i,shopId,authToken,close}:{
 invoice:Receivable;shopId:string;authToken:string;close:()=>void;
}){
 const [events,setEvents]=useState<Activity[]|null>(null);
 const [error,setError]=useState('');
 useEffect(()=>{
  const c=new AbortController();
  const params=new URLSearchParams({source:i.source,id:i.id});
  fetch('/api/receivable-activity?'+params,{cache:'no-store',signal:c.signal,
    headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId}})
   .then(async r=>{
    if(!r.ok)throw Error();
    const data=await r.json();
    if(c.signal.aborted)return;
    if(!matchesSnapshot(i,data,shopId)){
     setError('The history does not match this snapshot. Close and refresh receivables.');
     return;
    }
    setEvents(data.events);
   }).catch(()=>{if(!c.signal.aborted)setError('History unavailable. Close and refresh receivables to try again.');});
  return ()=>c.abort();
 },[i,shopId,authToken]);
 return <AccountingEditorModal title={i.invoice_number} subtitle={i.customer_name+' · '+i.invoice_day}
  closeLabel="Close invoice history" busy={false} compact={false} onClose={close}>
  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <InvoiceStatus invoice={i}/>
    <span>{i.source==='Historical'?'Activated opening balance':'Credit sale'} · {i.due_date?'Due '+i.due_date:'No due date'}</span>
   </div>
   <div className="grid grid-cols-2 gap-3 rounded-xl border bg-slate-50 p-3 sm:grid-cols-4">
    {[[i.source==='Sale'?'Invoice total':'Opening balance',i.total],['Paid',i.paid],
      ['Return credit',i.return_reduction],['Outstanding',i.bucket==='Review'?null:i.outstanding]].map(([label,n])=>
     <div key={String(label)}><p className="text-xs text-slate-600">{label}</p>
      <strong className="tabular-nums">{typeof n==='number'?'Rs. '+rupees(n):'Review'}</strong></div>)}
   </div>
   {i.bucket==='Review'&&<p role="alert" className="text-amber-900">Review required. Amounts are provisional.</p>}
   {i.pending_cheques>0&&<p className="rounded-lg bg-amber-50 p-3 text-amber-900">Rs. {rupees(i.pending_cheques)} in pending cheques remains outstanding until clearance.</p>}
   {i.uncovered===null?<p className="text-amber-900">Check the customer ledger and unallocated entries before collecting.</p>:
    i.pending_cheques>0&&typeof i.uncovered==='number'&&<p>Outside pending cheques · <strong>Rs. {rupees(i.uncovered)}</strong></p>}
   <h3 className="font-bold">Payments, returns and cheques</h3>
   {error?<p role="alert" className="text-red-800">{error}</p>:events===null?<p>Loading invoice history…</p>:
    events.length===0?<p>No payments, returns or cheques recorded for this bill.</p>:
    <ol className="divide-y">{events.map((e,k)=><li key={k} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3">
     <time className="text-slate-600">{e.date}</time>
     <div className="min-w-0 flex-1">
      <strong>{e.kind}{e.kind==='Payment'||e.kind==='Cheque'?' · '+e.detail:''}</strong>
      <p className="text-xs text-slate-600">{e.reference}</p>
      {e.kind==='Sales return'&&<p>{e.detail}</p>}
      {e.extra>0&&<p>Separate customer credit · Rs. {rupees(e.extra)}</p>}
      {e.kind==='Cheque'&&<p className="text-xs">Cheque status only. Collections appear as payments.</p>}
      {e.kind.endsWith('refund')&&<p className="text-xs">Linked to {e.detail} · shown separately from debt reductions</p>}
     </div>
     <div className="text-right"><strong className="tabular-nums">Rs. {rupees(e.amount)}</strong>
      <p className="text-xs text-slate-600">{e.kind==='Sales return'?'Debt reduction':e.kind==='Cheque'?'Face value':e.kind==='Payment'?'Applied payment':'Refund'}</p></div>
    </li>)}</ol>}
  </div>
  <footer className="flex justify-end border-t"><button type="button" className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white" onClick={close}>Done</button></footer>
 </AccountingEditorModal>;
}
