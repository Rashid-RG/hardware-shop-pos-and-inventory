import React,{useEffect,useState} from 'react';
import type {SalesTransaction} from '../types';
import type {Receivable} from '../utils/receivableRegister';
import {chequeCoverage,customerChequeRows,pendingCheque,type CustomerChequeRow} from '../utils/customerChequeCoverage';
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

export function ChequeSummary({data,debt,transactions,history=false,refresh,view,register}:{
  data?:Snapshot;debt:number;transactions:SalesTransaction[];history?:boolean;refresh:()=>void;view:()=>void;register?:()=>void
}){
  const {rows=[],account}=data||{};
  const {pending,total,uncovered}=chequeCoverage(rows,debt);
  const reconciled=total<=debt&&account?.requires_review===false&&account.recorded_balance===debt&&account.pending_cheques===total;
  const visible=history?rows:pending;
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
      {visible.map(q=><div key={q.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 border-t py-2">
        <div className="mr-auto"><strong>#{q.chequeNumber} · {q.issuingBank}</strong>
          <p>{q.historicalBillNumber||transactions.find(t=>t.id===q.invoiceId)?.invoiceNumber||(q.invoiceId||q.historicalBillId?'Check invoice':'Customer account')}</p>
          <p className="text-xs text-slate-600">Received {q.receivedDate} · Due {q.dueDate}{q.depositedDate&&' · Deposited '+q.depositedDate}
            {q.status==='Cleared'&&q.clearanceReviewRequired===false&&q.clearedDate&&' · Cleared '+q.clearedDate}</p>
        </div>
        <span className="ars-activity-status" data-state={q.status}>{q.clearanceReviewRequired?'Review clearance':q.status}</span>
        <strong className="tabular-nums">{money(q.amount)}</strong>
      </div>)}
      {history&&!visible.length&&<p>No cheques recorded.</p>}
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
  return result?.data?<BouncedWarning rows={result.data.rows}/>:<p className="text-xs text-amber-900">{result?'Cheque history unavailable. Check before extending credit.':'Checking cheque history…'}</p>;
}
