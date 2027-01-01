import React,{useEffect,useState} from 'react';
import type {SalesTransaction} from '../types';
import type {Receivable} from '../utils/receivableRegister';
import {reportDay} from "../utils/reporting";
import {chequeState,chequeCoverage,customerChequeRows,pendingCheque,type CustomerChequeRow} from '../utils/customerChequeCoverage';
import {sumMoney} from '../utils/invoiceTotals';

type Account={id:string;recorded_balance:number;pending_cheques:number;requires_review:boolean};
type Snapshot={rows:CustomerChequeRow[];account?:Account;invoices:Receivable[]};
const money=(n:number)=>'Rs. '+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});

// A new identity or revision invalidates the previous response immediately.
export function useChequeRegister(token?:string,shop?:string,customer?:string,revision=0,aging=false){
  const key=JSON.stringify([token,shop,customer,revision,aging]);
  const [result,setResult]=useState<{key:string;data?:Snapshot}>();
  useEffect(()=>{
    setResult(undefined);
    if(!token||!shop||customer==='cust-walkin')return;
    const controller=new AbortController();
    const read=async(path:string)=>{
      const response=await fetch(path,{cache:'no-store',headers:{Authorization:'Bearer '+token,'X-Shop-Id':shop},signal:controller.signal});
      if(!response.ok)throw Error('Unavailable');
      return response.json();
    };
    Promise.all([read('/api/customer-cheques'),aging?read('/api/receivable-aging?includeSettled=1').catch(()=>null):null])
      .then(([all,report])=>{
        if(!Array.isArray(all))throw Error();
        const rows=customerChequeRows(all,shop,customer);
        const account=report?.customers?.find((a:Account)=>a.id===customer);
        const invoices=report?.invoices?.filter((i:Receivable)=>i.customer_id===customer&&i.source==='Sale')||[];
        if(!controller.signal.aborted)setResult({key,data:{rows,account,invoices}});
      }).catch(()=>{if(!controller.signal.aborted)setResult({key});});
    return ()=>controller.abort();
  },[key]);
  return result?.key===key?result:undefined;
}

export function BouncedWarning({rows}:{rows:CustomerChequeRow[]}){
  const bounced=rows.filter(q=>q.status==='Bounced');
  if(!bounced.length)return null;
  return <div role="status" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
    <strong>Bounced cheques · Review before extending credit</strong>
    {bounced.map(q=><p key={q.id}>#{q.chequeNumber} · {q.issuingBank} · {money(q.amount)} · {q.bounceReason||'See cheque history'}</p>)}
  </div>;
}

const emptyFilters={query:'',status:'',from:'',to:''};
const field='mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal';

function ChequeTimeline({q}:{q:CustomerChequeRow}){
  const events=[
    ['Received',q.receivedDate],['Deposited',q.depositedDate],
    ['Cleared',q.status==='Cleared'&&q.clearanceReviewRequired===false&&q.clearedDate],
    ['Bounced',q.status==='Bounced'&&q.bouncedDate],
    ['Returned',q.status==='Returned'&&q.returnedDate],
    ['Cancelled',q.status==='Cancelled'&&q.cancelledDate],
    ['Refunded',!q.refundReviewRequired&&!!q.refundedAmount&&q.refundDate]
  ];
  return <details className="mt-2 text-xs">
    <summary className="w-fit cursor-pointer font-semibold text-indigo-800">Cheque timeline</summary>
    <ol className="mt-2 flex flex-wrap gap-2">
      {events.map(([label,date])=>date&&<li key={String(label)} className="rounded bg-slate-100 px-3 py-2">
        <strong className="block">{label}</strong><time className="whitespace-nowrap">{date}</time>
      </li>)}
    </ol>
    {q.status==='Bounced'&&q.bounceReason&&<p className="mt-2 text-rose-900">{q.bounceReason}</p>}
  </details>;
}

export function ChequeSummary({data,debt,transactions,history=false,refresh,view,register}:{
  data?:Snapshot;debt:number;transactions:SalesTransaction[];history?:boolean;refresh:()=>void;view:()=>void;register?:()=>void
}){
  const {rows=[],account}=data||{};
  const {pending,total,uncovered}=chequeCoverage(rows,debt);
  const reconciled=total<=debt&&account?.requires_review===false&&account.recorded_balance===debt&&account.pending_cheques===total;
  const [filters,setFilters]=useState(emptyFilters);
  const today=reportDay(new Date());
  const invoiceNumbers=new Map(transactions.map(t=>[t.id,t.invoiceNumber]));
  const invoice=(q:CustomerChequeRow)=>q.historicalBillNumber||(q.invoiceId&&invoiceNumbers.get(q.invoiceId))||
    (q.invoiceId||q.historicalBillId?'Check invoice':'Customer account');
  const query=filters.query.trim().toLowerCase();
  const invalid=!!filters.to&&filters.from>filters.to;
  const visible=history?rows.filter(q=>
    (!filters.status||filters.status===q.status||chequeState(q,today).endsWith('· '+filters.status))&&
    (!filters.from||q.dueDate>=filters.from)&&(!filters.to||q.dueDate<=filters.to)&&
    ['#'+q.chequeNumber,q.issuingBank,q.depositAccountName,invoice(q)].join(' ').toLowerCase().includes(query)
  ):pending;
  return <section className="space-y-3 rounded-xl border bg-white p-3 text-sm" aria-label="Customer cheques">
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="mr-auto font-bold">{history?'Cheque history':'Cheque coverage'}</h3>
      <button type="button" onClick={refresh} className="font-semibold text-indigo-800">Refresh cheques</button>
      {!history&&<button type="button" className="font-semibold text-indigo-800" onClick={view}>View cheque history</button>}
      {register&&<button type="button" className="rounded-lg bg-amber-400 px-3 py-2 font-bold text-slate-950" onClick={register}>Register cheque</button>}
    </div>
    {!data?<p role="status">Cheque information unavailable. Refresh before collecting.</p>:<>
      <BouncedWarning rows={rows}/>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg bg-amber-50 p-3">Pending cheques · {pending.length}<strong className="block text-base">{money(total)}</strong></div>
        <div className="rounded-lg bg-slate-50 p-3">Uncovered outstanding<strong className="block text-base">{reconciled?money(uncovered):'Check reconciliation'}</strong></div>
      </div>
      <p className="text-xs text-slate-600">Pending cheques leave the amount owed and available credit unchanged until clearance.</p>
      {history&&<>
        <div className="ars-history-filters border-t pt-3 text-xs font-semibold">
          <label>Search cheques<input className={field} type="search" placeholder="Cheque, invoice or bank" value={filters.query}
            onChange={e=>setFilters({...filters,query:e.target.value})}/></label>
          <label>Status<select className={field} value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value})}>
            <option value="">All statuses</option>
            {['Received','Post-dated','Due now','Deposited','Cleared','Bounced','Cancelled','Returned'].map(s=><option key={s}>{s}</option>)}
          </select></label>
          <label>Due from<input type="date" className={field} value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
          <label>Due to<input type="date" className={field} value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
          <button type="button" className="self-end rounded-lg border px-3 py-2" onClick={()=>setFilters(emptyFilters)}>Clear filters</button>
        </div>
        {invalid?<p role="alert">Choose an end date on or after the start date.</p>:
          <p role="status" className="text-xs text-slate-600">{visible.length} of {rows.length} cheques · Coverage above includes all cheques.</p>}
      </>}
      {visible.map(q=>{
        const state=chequeState(q,today);
        return <article key={q.id} className="border-t py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <strong className="mr-auto">#{q.chequeNumber} · {q.issuingBank}</strong>
            <span className="ars-activity-status" data-state={state}>{state}</span>
            <strong className="whitespace-nowrap tabular-nums">{money(q.amount)}</strong>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            <strong>{invoice(q)}</strong>
            <span className="whitespace-nowrap">Received {q.receivedDate}</span>
            <span className="whitespace-nowrap">Due {q.dueDate}</span>
            {q.depositedDate&&<span className="whitespace-nowrap">Deposited {q.depositedDate}</span>}
            {q.depositAccountName&&<span>Receiving account · {q.depositAccountName}</span>}
            {q.status==='Cleared'&&q.clearanceReviewRequired===false&&q.clearedDate&&<span className="whitespace-nowrap">Cleared {q.clearedDate}</span>}
            {q.status==='Bounced'&&q.bouncedDate&&<span className="whitespace-nowrap text-rose-900">Bounced {q.bouncedDate}</span>}
            {q.refundReviewRequired?<strong>Review refund</strong>:!!q.refundedAmount&&<strong>Refunded · {money(q.refundedAmount)}</strong>}
          </div>
          {history&&<ChequeTimeline q={q}/>}
        </article>;
      })}
      {history&&!invalid&&!visible.length&&<p>{rows.length?'No cheques match these filters.':'No cheques recorded.'}</p>}
    </>}
  </section>;
}

export function IncomingTotal({token,shop,revision}:{token:string;shop:string;revision:number}){
  const result=useChequeRegister(token,shop,undefined,revision);
  const pending=result?.data?.rows.filter(pendingCheque);
  return <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
    Pending customer cheques · <strong>{pending?money(sumMoney(pending.map(q=>q.amount))):result?'Unavailable':'Checking…'}</strong>
    <span className="ml-2 text-xs">Excluded from bank funds until clearance.</span>
  </div>;
}

export function CreditWarning({token,shop,customer}:{token:string;shop:string;customer:string}){
  const result=useChequeRegister(token,shop,customer);
  if(!result?.data)return <p className="text-xs text-amber-900">{result?'Cheque history unavailable. Check before extending credit.':'Checking cheque history…'}</p>;
  // Informational only. The invoice uses the actual outstanding balance and credit policy.
  const bounced=result.data.rows.filter(q=>q.status==='Bounced');
  if(!bounced.length)return null;
  return <details className="review-history">
    <summary>{bounced.length} bounced {bounced.length===1?'cheque':'cheques'} · {money(sumMoney(bounced.map(q=>q.amount)))}
      <span>History only</span>
    </summary>
    <p>Past cheques do not block billing. Unpaid balances still count toward the credit limit.</p>
    {bounced.map(q=><p key={q.id}><strong>#{q.chequeNumber}</strong> · {q.issuingBank} · {money(q.amount)} · {q.bounceReason||'See cheque history'}</p>)}
  </details>;
}
