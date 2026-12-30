import {useWorkCopy} from './WorkRecovery';
import React,{useEffect,useRef,useState} from 'react';
import {AccountingEditorModal} from './AccountingEditorModal';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
import {ReportExportMenu} from './ReportExportMenu';
import type {BusinessReport} from '../utils/businessReport';
import type {StoreSettings} from '../types';
import {filters,matches,rupees as money,status,sum,totals,type Filter,type Receivable as Invoice} from '../utils/receivableRegister';
import {InvoiceStatus,ReceivableDetail} from './ReceivableDetail';
type Customer={id:string;name:string;recorded_balance:number;invoice_balance:number;historical_balance:number;unallocated_payments:number;difference:number};
type Aging={includeSettled:boolean;pendingCheques:number;asOf:string;invoices:Invoice[];customers:Customer[];buckets:{bucket:string;amount:number}[];recordedReceivable:number;invoiceOutstanding:number;historicalOutstanding:number;unallocatedPayments:number;needsReview:number;invoicesRequiringReview:number};
type Pending={invoiceId:string;dueDate:string;evidence:string};
const control='min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 disabled:text-slate-500';
const tab=(active:boolean)=>active?'rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white':'rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100';
export default function ReceivableAgingPanel({authToken,shopId,owner,canApprove,settings}:{authToken:string;shopId:string;owner?:string;canApprove:boolean;settings:StoreSettings}){
 const [loaded,setLoaded]=useState<{scope:string;data:Aging}|null>(null),[revision,setRevision]=useState(0),[error,setError]=useState(''),[search,setSearch]=useState(''),[bucket,setBucket]=useState(''),[page,setPage]=useState(0),[mode,setMode]=useState<'invoices'|'customers'>('invoices'),[selected,setSelected]=useState<Invoice|null>(null),[dueDate,setDueDate]=useState(''),[evidence,setEvidence]=useState(''),[pending,setPending]=useState<Pending|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false);
 const [filter,setFilter]=useState<Filter>('All');
 const [detail,setDetail]=useState<Invoice|null>(null);
  const finishReceivableFollowUpDraft=useWorkCopy('Receivable follow-up',!!selected,{dueDate,evidence,id:selected?.id,source:selected?.source},d=>{
    if(!ready||pending||!canApprove||!data)return false;
    const row=data.invoices.find(x=>x.id===d.id&&x.source===d.source);if(!row||row.source!=='Sale'||row.bucket==='Review'||row.outstanding<=0||row.due_date)return false;setSelected(row);
    setDueDate(d.dueDate);setEvidence(d.evidence);
  },!!pending);

 const key='ars:due-date:'+JSON.stringify([owner||'',shopId]),scope=JSON.stringify([key,authToken,revision]),live=useRef(key),lock=useRef(false);live.current=key;
 const draftDirty=!!(dueDate||evidence);
 useWorkspaceBlocker(()=>lock.current||busy||!!selected&&!pending);
 const closeDueDate=()=>{if(lock.current||busy||pending)return;if(draftDirty&&!window.confirm('Discard unrecorded payment terms? No balance or payment will change.'))return;setSelected(null);setDueDate('');setEvidence('');setError('');};
 const data=loaded?.scope===scope?loaded.data:null;
 const headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId};
 useEffect(()=>{setFilter('All');setMode('invoices');setReady(false);setPending(null);setSelected(null);setSearch('');setBucket('');setPage(0);if(canApprove&&owner)try{setPending(JSON.parse(localStorage.getItem(key)||'null'));setReady(true);}catch{setError('Unable to read saved due-date request.');}},[key,canApprove]);
 useEffect(()=>{const c=new AbortController();setError('');setDetail(null);setPage(0);fetch('/api/receivable-aging?includeSettled=1',{headers,cache:'no-store',signal:c.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'Unable to load receivable aging.');if(!d.includeSettled)throw Error("Invoice history unavailable. Check the installed service version.");if(!c.signal.aborted)setLoaded({scope,data:d});}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[scope]);
 const send=async(p:Pending)=>{if(lock.current||busy||!canApprove||!owner)return;lock.current=true;setBusy(true);setError('');try{const r=await fetch('/api/receivable-aging/'+encodeURIComponent(p.invoiceId)+'/due-date',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({dueDate:p.dueDate,evidence:p.evidence})});const d=await r.json();if(!r.ok||d.invoiceId!==p.invoiceId||d.dueDate!==p.dueDate)throw Error(d.error||'Due date not confirmed.');localStorage.removeItem(key);if(live.current!==key)return;finishReceivableFollowUpDraft();setPending(null);setSelected(null);setRevision(n=>n+1);}catch(e){if(live.current===key)setError(e instanceof Error?e.message:'Retry the exact saved details.');}finally{lock.current=false;setBusy(false);if(live.current===key)setSelected(null);}};
 const submit=(e:React.FormEvent)=>{e.preventDefault();if(!selected||selected.due_date||!ready||pending||busy||!canApprove||!owner||lock.current||!dueDate||dueDate<selected.invoice_day||!evidence.trim())return;const p={invoiceId:selected.id,dueDate,evidence:evidence.trim()};try{localStorage.setItem(key,JSON.stringify(p));}catch{setError('Unable to persist due-date request safely.');return;}setPending(p);void send(p);};
 const q=search.toLowerCase().trim();
 const invoices=(data?.invoices||[]).filter(i=>matches(i,filter)&&(!bucket||i.bucket===bucket)&&[i.customer_name,i.invoice_number].some(v=>String(v||'').toLowerCase().includes(q))).reverse();
 const customers=(data?.customers||[]).filter(c=>String(c.name||'').toLowerCase().includes(q));
 const amounts=totals(invoices);
 const reset=()=>{setSearch('');setFilter('All');setBucket('');setPage(0);};
 const count=mode==='invoices'?invoices.length:customers.length,size=40;
 const overdue=sum((data?.buckets||[]).filter(b=>['1–30','31–60','61–90','90+'].includes(b.bucket)).map(b=>b.amount));
 const report=():BusinessReport=>{if(!data)throw Error('Load aging report first.');const invoiceMode=mode==='invoices';const review=data.needsReview>0||data.invoicesRequiringReview>0;return {title:invoiceMode?'Customer receivable aging — invoices':'Customer receivable ledger reconciliation',filename:'ars-receivable-'+mode+'-'+data.asOf,period:'Current snapshot '+data.asOf+(invoiceMode?' | '+filter+' | '+(bucket||'All aging categories'):'')+' | '+count+' records | Unallocated payments excluded from invoices'+(review?' | REVIEW REQUIRED':''),headers:invoiceMode?['Bill / source','Customer','Invoice date','Due date','Invoice total','Allocated payments','Return credit','Outstanding','Overdue days','Aging bucket','Pending cheques','Payment status','Has return']:['Customer','Recorded credit balance','Invoice balance','Historical balance','Unallocated payments','Ledger difference'],moneyColumns:invoiceMode?[4,5,6,7,10]:[1,2,3,4,5],rows:invoiceMode?invoices.map(i=>[i.invoice_number+' ('+i.source+')',i.customer_name,i.invoice_day,i.due_date||'Not recorded',i.total,i.paid,i.return_reduction??0,i.bucket==='Review'?'Review':i.outstanding,i.bucket==='Settled'?'—':i.overdue_days??'Unknown',i.bucket,i.pending_cheques,status(i),i.return_count?'Yes':'No']):customers.map(c=>[c.name,c.recorded_balance,c.invoice_balance,c.historical_balance,c.unallocated_payments,c.difference]),summary:[...(invoiceMode?[{label:'Matching bill totals',value:amounts.invoiced},{label:'Matching payments',value:amounts.paid},{label:'Matching return credit',value:amounts.returns},{label:'Matching pending cheques',value:amounts.pending},{label:'Matching outstanding',value:amounts.outstanding??'Review'}]:[]),{label:'Entire shop recorded receivable',value:data.recordedReceivable},{label:'Recorded invoice outstanding (may require review)',value:data.invoiceOutstanding},{label:'Activated historical outstanding',value:data.historicalOutstanding},{label:'Entire shop known overdue',value:overdue},{label:'Entire shop unallocated payments',value:data.unallocatedPayments},{label:'Invoice records requiring review',value:data.invoicesRequiringReview},{label:'Customer ledgers requiring review',value:data.needsReview}],csvPreamble:[['As of',data.asOf],['Scope',invoiceMode?filter+' · '+(bucket||'All aging categories'):'Reconciliation'],['Basis','Historical bills use opening amounts. Pending cheques do not reduce debt.'],...(invoiceMode?[['Matching invoiced',amounts.invoiced],['Matching paid',amounts.paid],['Matching return credit',amounts.returns],['Matching pending cheques',amounts.pending],['Matching outstanding',amounts.outstanding??'Review']]:[]),['Entire shop recorded receivable',data.recordedReceivable],['Recorded invoice outstanding (may require review)',data.invoiceOutstanding],['Invoice records requiring review',data.invoicesRequiringReview],['Customer ledgers requiring review',data.needsReview],['Entire shop known overdue',overdue],['Entire shop unallocated payments',data.unallocatedPayments]]};};
 return <section className="ars-receivables space-y-3 rounded-xl border bg-white p-4 text-slate-900">
 <header className="flex flex-wrap items-center justify-between gap-2">
  <div><h3 className="text-lg font-bold">Customer receivables</h3>
   <p className="text-xs text-slate-600">Entire shop{data?' · '+data.asOf:''} · Aging uses verified due dates.</p></div>
  <button type="button" disabled={busy} onClick={()=>setRevision(n=>n+1)} className={control}>Refresh receivables</button>
 </header>
 {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}{pending&&canApprove&&<div className="bg-amber-50 rounded p-3 text-sm"><strong>Saved due date awaiting confirmation</strong><p>{pending.invoiceId} · {pending.dueDate} · {pending.evidence}</p><button type="button" disabled={busy} onClick={()=>void send(pending)} className="border rounded p-2 mt-2">Retry exact details</button></div>}
 {data&&<><div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">{[{label:'Recorded customer balance',value:data.recordedReceivable},{label:'Recorded invoice outstanding',value:data.invoiceOutstanding},{label:'Historical outstanding',value:data.historicalOutstanding},{label:'Pending cheques',value:data.pendingCheques},{label:'Known overdue',value:overdue},{label:'Unallocated payments',value:data.unallocatedPayments}].map(x=><div key={x.label} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-600">{x.label}</p><strong>Rs. {money(x.value)}</strong></div>)}</div>
 {(data.needsReview>0||data.invoicesRequiringReview>0)&&<p role="alert" className="bg-amber-50 rounded p-3 text-sm">Review {data.needsReview} customer ledger(s) and {data.invoicesRequiringReview} invoice(s). Recorded balances and allocated invoice balances may differ; unallocated payments have not been distributed. Outstanding totals are provisional and may include unreconciled records.</p>}
 <details className="rounded-lg border border-slate-200">
  <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Aging breakdown · {data.buckets.filter(b=>b.amount!==0).map(b=>b.bucket+' Rs. '+money(b.amount)).join(' · ')||'No open balances'}</summary>
  <div className="grid grid-cols-2 gap-2 p-2 sm:grid-cols-4">
   {data.buckets.map(b=><button type="button" key={b.bucket} onClick={()=>{reset();setMode('invoices');setBucket(b.bucket);}} className={control+' text-left'}>
    <span className="block text-xs">{b.bucket}</span><strong>Rs. {money(b.amount)}</strong></button>)}
  </div>
 </details>
 <div className="flex flex-wrap items-center justify-between gap-2">
  <nav aria-label="Receivable views" className="flex flex-wrap gap-1">
   {(['invoices','customers'] as const).map(v=><button type="button" key={v} aria-pressed={mode===v} onClick={()=>{setMode(v);reset();}} className={tab(mode===v)}>{v==='invoices'?'Invoices':'Customer reconciliation'}</button>)}
  </nav>
  <ReportExportMenu settings={{...settings,activeShopId:shopId}} report={report}/>
 </div>
 <div className="flex flex-wrap items-center gap-2">
  <input type="search" aria-label="Search customer or invoice" placeholder={mode==='invoices'?'Search customer or invoice':'Search customer'} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} className={control+' flex-1'}/>
  {mode==='invoices'&&<>
   <select aria-label="Payment status" value={filter} onChange={e=>{setFilter(e.target.value as Filter);setPage(0);setBucket('');}} className={control}>
    {filters.map(f=><option key={f} value={f}>{f==='All'?'All invoices':f==='Open'?'Open balances':f}</option>)}
   </select>
   <select aria-label="Aging bucket" value={bucket} onChange={e=>{setBucket(e.target.value);setPage(0);}} className={control}>
    <option value="">All aging categories</option>{data.buckets.map(b=><option key={b.bucket}>{b.bucket}</option>)}<option>Settled</option>
   </select>
  </>}
  <button type="button" className={control} onClick={reset}>Reset</button>
 </div>
 {mode==='invoices'&&<>
  <p className="text-xs font-semibold text-slate-600" aria-live="polite">{count} matching {count===1?'bill':'bills'} · LKR</p>
  <div className="grid grid-cols-2 gap-2 md:grid-cols-5" aria-label="Matching invoice totals">
   {[{label:'Total invoiced',value:amounts.invoiced},{label:'Paid',value:amounts.paid},{label:'Return credit',value:amounts.returns},{label:'Pending cheques',value:amounts.pending},{label:'Outstanding',value:amounts.outstanding}].map(x=>
    <div className="rounded-lg border border-teal-100 bg-teal-50 p-3" key={x.label}><p className="text-xs font-medium text-teal-900">{x.label}</p>
     <strong>{x.value===null?'Review':'Rs. '+money(x.value)}</strong></div>)}
  </div>
  <p className="text-xs text-slate-600">Outstanding = total − paid − return credit. Pending cheques stay outstanding until cleared.
   {invoices.some(i=>i.source==='Historical')&&' Historical bills use their opening balance.'}
   {filter==='Returned'&&' Includes partial returns and credit issued after payment.'}</p>
 </>}
 <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label="Receivable results">
  <table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-700"><tr>
   {(mode==='invoices'?['Invoice / customer','Due date','Total','Paid','Return credit','Pending','Outstanding','Status / aging']:['Customer','Recorded balance','Invoice balance','Historical balance','Unallocated','Difference']).map((h,n)=>
    <th key={h} scope="col" className={(mode==='invoices'?n>=2&&n<=6:n>=1)?'text-right':''}>{h}</th>)}
  </tr></thead><tbody>
   {mode==='invoices'?invoices.slice(page*size,(page+1)*size).map(i=>
    <tr key={i.source+':'+i.id} className="border-t">
     <td><button type="button" onClick={()=>setDetail(i)} className="text-left font-semibold text-teal-800 underline underline-offset-2">{i.invoice_number}</button>
      <p className="text-xs text-slate-600">{i.customer_name} · {i.invoice_day}{i.source==='Historical'?' · Historical':''}</p></td>
     <td>{i.due_date||'—'}{i.due_date_evidence&&<p className="text-xs text-slate-600">{i.due_date_evidence}</p>}
      {i.source==='Sale'&&i.outstanding>0&&!i.due_date&&i.bucket!=='Review'&&canApprove&&owner&&!pending&&
       <button type="button" disabled={busy||!ready} onClick={()=>{if(lock.current||busy||selected||pending||!ready)return;setError('');setSelected(i);setDueDate('');setEvidence('');}} className={control}>Set due date</button>}</td>
     {[i.total,i.paid,i.return_reduction,i.outstanding].map((v,n)=><React.Fragment key={n}>
      {n===3&&<td className="text-right tabular-nums text-amber-900">{i.pending_cheques?money(i.pending_cheques):'—'}</td>}
      <td className={'text-right tabular-nums '+(n===3?'font-bold':'')}>{n===3&&i.bucket==='Review'?'Review':money(v)}
       {n===3&&i.uncovered===null&&i.bucket!=='Review'&&<p className="text-xs text-amber-800">Check allocation</p>}
       {n===3&&i.pending_cheques>0&&typeof i.uncovered==='number'&&<p className="text-xs font-normal text-slate-600">Uncovered {money(i.uncovered)}</p>}</td>
     </React.Fragment>)}
     <td><InvoiceStatus invoice={i}/>
      {i.return_count>0&&i.return_reduction===0&&<p className="text-xs text-indigo-800">Return recorded</p>}
      {i.bucket!=='Settled'&&i.bucket!=='Review'&&<p className="text-xs text-slate-600">{i.bucket}{i.overdue_days!==null&&i.overdue_days>0?' · '+i.overdue_days+' days':''}</p>}</td>
    </tr>):customers.slice(page*size,(page+1)*size).map(c=>
     <tr key={c.id} className="border-t"><td>{c.name}</td>{[c.recorded_balance,c.invoice_balance,c.historical_balance,c.unallocated_payments,c.difference].map((v,n)=><td key={n} className="text-right tabular-nums">{money(v)}</td>)}</tr>)}
  </tbody></table>{!count&&<p className="p-3 text-sm">No matching records.</p>}
 </div>
 <div className="flex flex-wrap items-center gap-2 text-sm"><span>{count?page*size+1:0}–{Math.min((page+1)*size,count)} of {count}</span>
  {count>size&&<><button type="button" disabled={!page} onClick={()=>setPage(n=>n-1)} className={control}>Previous</button><button type="button" disabled={(page+1)*size>=count} onClick={()=>setPage(n=>n+1)} className={control}>Next</button></>}
 </div>
 {detail&&data.invoices.includes(detail)&&!selected&&<ReceivableDetail invoice={detail} shopId={shopId} authToken={authToken} close={()=>setDetail(null)}/>}
 </>}
 {!data&&!error&&<p className="text-sm">Loading receivables…</p>}
 {selected&&canApprove&&owner&&!pending&&<AccountingEditorModal title="Register verified due date" subtitle={selected.invoice_number+' · '+selected.customer_name} closeLabel="Close due date editor" busy={busy} onClose={closeDueDate}><form onSubmit={submit} className="min-h-0 flex flex-1 flex-col"><fieldset disabled={busy} className="min-h-0 flex-1 overflow-y-auto p-4 space-y-3"><label className="block text-sm">Agreed payment date<input type="date" required min={selected.invoice_day} value={dueDate} onChange={e=>setDueDate(e.target.value)} className="block w-full border rounded p-2"/></label><label className="block text-sm">Supporting agreement reference<input required maxLength={500} value={evidence} onChange={e=>setEvidence(e.target.value)} className="block w-full border rounded p-2"/></label><p className="text-xs text-slate-500">This registers agreed terms without changing the invoice or customer balance. Amendments require a separate audited workflow.</p>{error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}</fieldset><footer className="shrink-0 flex justify-end gap-2 border-t bg-white p-4"><button type="button" disabled={busy} onClick={closeDueDate} className="border rounded p-2">Cancel</button><button type="submit" disabled={!ready||busy||!!pending} className="bg-slate-900 text-white rounded p-2">Register due date</button></footer></form></AccountingEditorModal>}</section>;
}
