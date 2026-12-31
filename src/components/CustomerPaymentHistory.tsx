import {receiptNumber} from '../utils/receiptReference';
import {chequeLabel,receiptCheque,collectionNote} from '../utils/customerChequeCoverage';
import React,{useEffect,useState} from 'react';
import type {Customer,CustomerCreditPayment,SalesTransaction,StoreSettings} from '../types';
import type {CustomerReturnHistory} from '../utils/customerReturnHistory';
import {itemRefund,classifyCollection,summarizeCollections,type ClearedCollectionEvidence} from '../utils/collectionHistory';
import {reportDay} from '../utils/reporting';
import type {BusinessReport} from '../utils/businessReport';
import {ReportExportMenu} from './ReportExportMenu';

type Props={
  shopId?:string; token?:string; customer:Customer; settings:StoreSettings;
  payments:CustomerCreditPayment[]; invoices:SalesTransaction[]; returns?:CustomerReturnHistory;
  staffName?:(value?:string)=>string|undefined;
  onViewCheques?:()=>void;
  onRegisterCheque?:()=>void;
  receipt:(id:string,mode:'print'|'download')=>Promise<void>;
};
type Evidence={accounts:Map<string,string>; cheques:ClearedCollectionEvidence[]};
type Filters={query:string;method:string;from:string;to:string};
const empty:Filters={query:'',method:'',from:'',to:''};
const money=(n:number)=>'Rs. '+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const field='mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal';
const button='rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold hover:bg-slate-50';

export function paymentRows(props:Pick<Props,'shopId'|'customer'|'payments'|'invoices'|'returns'>,filters:Filters,evidence?:Evidence){
  const {shopId,customer,payments,invoices,returns}=props;
  if(!shopId||customer.shopId!==shopId)return [];
  const scoped=invoices.filter(i=>i.customerId===customer.id&&i.shopId===shopId);
  const search=filters.query.trim().toLowerCase();
  return payments.filter(p=>p.customerId===customer.id&&p.shopId===shopId).map(p=>{
    const day=reportDay(p.date);
    const invoice=p.receiptSnapshot?.invoiceNumber||scoped.find(i=>i.id===p.invoiceId)?.invoiceNumber||(p.invoiceId?'Check invoice':'Customer account');
    const classification=classifyCollection(p,scoped,returns,evidence?.cheques);
    const account=p.paymentMethod==='Advance Allocation'?'—':evidence?.accounts.get(p.id)??(evidence?'No linked account':'Unavailable');
    return {...p,invoice,itemRefund:itemRefund(p,returns),classification,account,day,number:receiptNumber(p.id),cheque:receiptCheque(p,evidence?.cheques)};
  }).filter(r=>(!filters.from||r.day>=filters.from)&&(!filters.to||r.day<=filters.to)
    &&(!filters.method||r.paymentMethod===filters.method)
    &&[r.id,r.number,r.cheque?.number,r.cheque?.bank,r.invoice,r.note,r.account,r.createdBy,r.paymentMethod,r.classification].join(' ').toLowerCase().includes(search))
    .sort((a,b)=>b.day.localeCompare(a.day)||String(b.date).localeCompare(String(a.date))||a.id.localeCompare(b.id));
}

export function CustomerPaymentHistory(props:Props){
  const {shopId,token,customer,payments,settings,receipt}=props;
  const [filters,setFilters]=useState(empty);
  const [limit,setLimit]=useState(25);
  const [revision,retry]=useState(0);
  const [loaded,setLoaded]=useState<{key:string;token:string;evidence?:Evidence}>();
  const scoped=!!shopId&&shopId===customer.shopId;
  const source=payments.filter(p=>scoped&&p.shopId===shopId&&p.customerId===customer.id);
  const key=JSON.stringify([shopId,customer.id,revision,source.map(p=>[p.id,p.amount,p.date,p.paymentMethod])]);
  const needCheques=source.some(p=>p.paymentMethod==='Cheque');
  const enabled=scoped&&!!token&&source.length>0;
  const current=enabled&&loaded?.key===key&&loaded.token===token?loaded:undefined;
  useEffect(()=>{
    if(!enabled||!token||!shopId)return;
    const abort=new AbortController();
    async function read(url:string){
      const res=await fetch(url,{headers:{Authorization:'Bearer '+token,'X-Shop-Id':shopId!},cache:'no-store',signal:abort.signal});
      if(!res.ok)throw Error('History unavailable');
      return res.json();
    }
    Promise.all([read('/api/customers/'+encodeURIComponent(customer.id)+'/payment-destinations'),
      needCheques?read('/api/customer-cheques'):[]]).then(([data,cheques])=>{
      if(data?.shopId!==shopId||data.customerId!==customer.id||!Array.isArray(data.rows)||!Array.isArray(cheques))throw Error();
      const accounts=new Map<string,string>();
      for(const r of data.rows){
        if(typeof r.paymentId!=='string'||accounts.has(r.paymentId))throw Error();
        accounts.set(r.paymentId,typeof r.accountName==='string'&&r.accountName.trim()?r.accountName:'Check account');
      }
      if(!abort.signal.aborted)setLoaded({key,token,evidence:{accounts,cheques}});
    }).catch(()=>{if(!abort.signal.aborted)setLoaded({key,token});});
    return ()=>abort.abort();
  },[enabled,token,shopId,customer.id,key,needCheques]);

  if(!scoped)return <p role="alert">Reopen this customer in the active shop.</p>;
  const rows=paymentRows(props,filters,current?.evidence);
  const totals=summarizeCollections(rows);
  const invalid=!!filters.from&&!!filters.to&&filters.from>filters.to;
  const loading=enabled&&!current;
  const update=(changes:Partial<Filters>)=>{setFilters({...filters,...changes});setLimit(25);};
  const report=():BusinessReport=>({
    title:'Payment history — '+customer.name,filename:'ars-customer-payments',
    period:[filters.from||'All dates',filters.to||'Latest',filters.method||'All methods',filters.query].filter(Boolean).join(' | '),
    headers:['Date','Invoice','Receipt reference','Method','Received into','Recorded by','Status','Amount (LKR)','Note','Receipt number','Cheque / bank','Cleared'],
    rows:rows.map(r=>[r.day,r.invoice,r.id,r.paymentMethod,r.account,r.createdBy||'—',r.classification,r.amount,r.note||'',r.number,chequeLabel(r,current?.evidence?.cheques),r.cheque?.day||'']),
    moneyColumns:[7],summary:[{label:'Matching payments',value:rows.length},{label:'For review',value:totals.reviewCount},
      ...(!totals.reviewCount?[{label:'Retained receipts (LKR)',value:totals.received},{label:'Refunded (LKR)',value:totals.refunded},{label:'Advance allocations (LKR)',value:totals.allocated}]:[])]
  });
  return <section aria-label="Payment history" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-lg font-bold">Payment history</h3>
        <p className="text-xs text-slate-600">Credit payments by receipt date. See pending cheques in Cheque history.</p></div>
      <div className="flex flex-wrap items-center gap-2">
        {props.onViewCheques&&<button type="button" className={button} onClick={props.onViewCheques}>View cheque history</button>}
        {props.onRegisterCheque&&<button type="button" className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950" onClick={props.onRegisterCheque}>Register cheque</button>}
        <button type="button" className={button} onClick={()=>update(empty)}>Clear filters</button>
        {!invalid&&!loading&&rows.length>0&&<ReportExportMenu report={report} settings={settings}/>}
      </div>
    </header>
    <div className="grid grid-cols-1 gap-3 text-xs font-semibold sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
      <label>Search payments<input className={field} type="search" placeholder="Invoice, receipt, cheque, bank or note" value={filters.query} onChange={e=>update({query:e.target.value})}/></label>
      <label>Method<select className={field} value={filters.method} onChange={e=>update({method:e.target.value})}>
        <option value="">All methods</option>{[...new Set(source.map(p=>p.paymentMethod))].sort().map(m=><option key={m}>{m}</option>)}
      </select></label>
      <label>From<input className={field} type="date" value={filters.from} onChange={e=>update({from:e.target.value})}/></label>
      <label>To<input className={field} type="date" value={filters.to} onChange={e=>update({to:e.target.value})}/></label>
    </div>
    {loading&&<p role="status">Checking receiving accounts…</p>}
    {current&&!current.evidence&&<p role="alert">Account or cheque details unavailable. <button type="button" className={button} onClick={()=>retry(n=>n+1)}>Retry lookup</button></p>}
    {invalid?<p role="alert">Choose an end date on or after the start date.</p>:!rows.length?
      <p className="py-6 text-center text-slate-600">{source.length?'No payments match these filters.':'No credit payments recorded for this customer.'}</p>:<>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#182a45] px-4 py-3 text-white tabular-nums">
        <span>{rows.length} matching {rows.length===1?'record':'records'}</span>
        {totals.reviewCount?<span className="text-amber-300">{totals.reviewCount} for review · Totals unavailable</span>:<>
          <span>Retained receipts <strong className="text-amber-300">{money(totals.received)}</strong></span>
          <span>Refunded <strong>{money(totals.refunded)}</strong></span>
          <span>Advances applied <strong>{money(totals.allocated)}</strong></span></>}
      </div>
      {!token&&<p className="text-xs text-slate-600">Ask a manager to verify refunds and receiving accounts.</p>}
      <div className="ars-collection-list">
        {rows.slice(0,limit).map(r=>{
          const note=collectionNote(r.note,r.cheque);
          const status=r.classification==='Received'&&r.cheque?'Cheque cleared':r.classification;
          return <article key={r.id} className="ars-receipt-row border-b border-slate-200 py-3">
            <div>
              <strong>{r.invoice}</strong>
              <p className="text-xs font-semibold tabular-nums text-slate-700">{r.number}</p>
              <time className="whitespace-nowrap text-xs text-slate-600">{r.day}</time>
            </div>
            <div>
              <p>{r.paymentMethod} · {loading?'Checking…':r.account}</p>
              {r.cheque&&<>
                <p className="font-semibold text-slate-900">#{r.cheque.number} · {r.cheque.bank}</p>
                <p className="flex flex-wrap gap-x-3 text-xs text-teal-800">
                  {r.cheque.deposited&&<span className="whitespace-nowrap">Deposited {r.cheque.deposited}</span>}
                  <span className="whitespace-nowrap">Cleared {r.cheque.day}</span>
                </p>
              </>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="ars-activity-status" data-state={status}>{status}</span>
              <strong className="whitespace-nowrap tabular-nums">{money(r.amount)}</strong>
              {r.itemRefund>0&&<span className="text-xs text-rose-800">Refunded {money(r.itemRefund)} · Retained {money(Math.round((r.amount-r.itemRefund)*100)/100)}</span>}
            </div>
            <div className="flex flex-wrap gap-1">
              <button type="button" className={button} aria-label={'Reprint receipt '+r.number} onClick={()=>void receipt(r.id,'print')}>Reprint</button>
              <button type="button" className={button} aria-label={'Download receipt '+r.number} onClick={()=>void receipt(r.id,'download')}>PDF</button>
            </div>
            <details className="col-span-full text-xs text-slate-600">
              <summary className="w-fit cursor-pointer font-semibold text-indigo-800">Receipt details</summary>
              {r.receiptSnapshot&&<div className="my-2 flex flex-wrap gap-x-5 gap-y-2 rounded-lg bg-slate-50 p-2 tabular-nums">
                {r.receiptSnapshot.invoiceTotal!=null&&<p>Invoice total · {money(r.receiptSnapshot.invoiceTotal)}</p>}
                <p>Received · {money(r.amount)}</p>
                <p>Balance after · {money(r.receiptSnapshot.balanceAfter)}</p>
              </div>}
              <p>Recorded by · {props.staffName?.(r.createdBy)||'Staff member'}</p>
              {note&&<p>{note}</p>}
            </details>
          </article>;
        })}
      </div>
      {rows.length>limit&&<button type="button" className={button} onClick={()=>setLimit(n=>n+25)}>Show more · {limit} of {rows.length}</button>}
    </>}
  </section>;
}
