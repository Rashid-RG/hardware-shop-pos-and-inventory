import {useListState,useTask} from './WorkflowLinks';
import React,{useEffect,useState} from 'react';
import {ArrowLeft,RefreshCw,Search} from 'lucide-react';
import type {Customer,CustomerCreditPayment,Role,SalesTransaction,StoreSettings} from '../types';
import {reportDay} from '../utils/reporting';
import {sumMoney} from '../utils/invoiceTotals';
import {useCustomerReturnHistory} from '../utils/customerReturnHistory';
import {itemRefund,classifyCollection,summarizeCollections,type ClearedCollectionEvidence} from '../utils/collectionHistory';
import {CustomerLedgerPanel} from './CustomerLedgerPanel';
import WhatsAppReminderPanel from './WhatsAppReminderPanel';
import OutstandingsView from './OutstandingsView';
import {ReportExportMenu} from './ReportExportMenu';

type Props={authToken:string;shopId:string;settings:StoreSettings;role:Role;customers:Customer[];transactions:SalesTransaction[];payments:CustomerCreditPayment[];onRefresh:()=>Promise<void>;onCollect:(customerId:string,invoiceId:string)=>void};
type Bill={id:string;invoice_number:string;customer_id:string;bucket:string;overdue_days:number|null;outstanding:number;source?:string;pending_cheques:number};
type Account={id:string;name:string;recorded_balance:number;requires_review:boolean;pending_cheques:number;difference:number;unallocated_payments:number};
type Snapshot={asOf:string;customers:Account[];invoices:Bill[];pendingCheques:number;recordedReceivable:number;buckets:{bucket:string;amount:number}[]};
type Section='Bills'|'Payment history'|'Ledger & statement'|'Reminders';
const colors:Record<string,string>={'1–30':'bg-sky-50 text-sky-900','31–60':'bg-amber-50 text-amber-900','61–90':'bg-orange-50 text-orange-900','90+':'bg-rose-100 text-rose-900','Review':'bg-violet-50 text-violet-900'};
const money=(value:number)=>'Rs. '+value.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
const button='rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:border-amber-500 disabled:opacity-50';
const needsReview=(a:Account)=>a.requires_review!==false||a.difference!==0||a.unallocated_payments!==0;

export function customerRows(data:Snapshot,customers:Customer[],shopId:string,query:string,bucket:string){
 const contacts=new Map(customers.filter(c=>c.shopId===shopId).map(c=>[c.id,c]));
 const bills=new Map<string,Bill[]>();
 for(const b of data.invoices){
  if(!bills.has(b.customer_id))bills.set(b.customer_id,[]);
  bills.get(b.customer_id)!.push(b);
 }
 const term=query.trim().toLowerCase();
 return data.customers.flatMap(account=>{
  const contact=contacts.get(account.id),all=bills.get(account.id)||[];
  const matching=bucket==='Overdue'?all.filter(b=>b.bucket!=='Review'&&(b.overdue_days??0)>0):bucket?all.filter(b=>b.bucket===bucket):all;
  if(bucket&&!matching.length)return [];
  if(term&&![account.name,contact?.phone,account.id,...matching.map(b=>b.invoice_number)].some(v=>v?.toLowerCase().includes(term)))return [];
  const review=needsReview(account)||all.some(b=>b.bucket==='Review');
  const days=all.reduce((n,b)=>Math.max(n,b.overdue_days??0),0);
  const available=review||account.recorded_balance<=0||account.pending_cheques!==0||!contact||contact.creditBalance!==account.recorded_balance?[]:
    matching.filter(b=>b.source==='Sale'&&b.outstanding>0&&b.pending_cheques===0&&(!term||[account.name,contact.phone,account.id,b.invoice_number].some(v=>v?.toLowerCase().includes(term))));
  return [{account,contact,days,review,matching,available}];
 }).sort((a,b)=>b.days-a.days||b.account.recorded_balance-a.account.recorded_balance||a.account.name.localeCompare(b.account.name));
}

export default function CustomerBalances(props:Props){
 const {shopId,authToken,customers,transactions,payments,settings,role,onRefresh,onCollect}=props;
 const [data,setData]=useState<Snapshot|null>(null);
 const [cheques,setCheques]=useState<ClearedCollectionEvidence[]>();
 const [query,setQuery]=useListState<string>('CustomerBalances/query',''),[bucket,setBucket]=useListState<string>('CustomerBalances/bucket',''),[limit,setLimit]=useState(30);
 const [selected,setSelected]=useListState<string>('CustomerBalances/selected',''),[section,setSection]=useListState<Section>('CustomerBalances/section','Bills');
 const [error,setError]=useState(''),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false);
 const request=useTask();
 useEffect(()=>{
   if(request?.task==='balances'){
     setSelected('');setQuery('');setBucket(request.overdue?'Overdue':'');setLimit(30);setSection('Bills');
   }
 },[request]);
 const returns=useCustomerReturnHistory(authToken,shopId,transactions,payments);
 useEffect(()=>{
  const c=new AbortController();
  setData(null);setCheques(undefined);setError('');
  const load=async(path:string)=>{
   const response=await fetch(path,{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId},cache:'no-store',signal:c.signal});
   if(!response.ok)throw Error('Unable to load current balances. Please retry.');
   return response.json();
  };
  load('/api/receivable-aging').then(d=>{if(!c.signal.aborted)setData(d);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});
  load('/api/customer-cheques').then(d=>{if(!c.signal.aborted&&Array.isArray(d))setCheques(d);}).catch(()=>{/* Never assume an unverified cheque cleared. */});
  return ()=>c.abort();
 },[shopId,authToken,revision]);
 async function refresh(){
  setBusy(true);
  try{await onRefresh();setRevision(v=>v+1);}
  catch{setError('Refresh failed. Check your connection and try again.');setData(null);}
  finally{setBusy(false);}
 }
 const scoped={...settings,activeShopId:shopId};
 const account=data?.customers.find(a=>a.id===selected);
 const contact=customers.find(c=>c.id===selected&&c.shopId===shopId);
 if(selected)return <section className="space-y-2">
  <div className="flex flex-wrap items-center gap-2">
  <button className={button} type="button" onClick={()=>setSelected('')}><ArrowLeft className="mr-2 inline h-4 w-4"/>Back to customer list</button>
  <h2 className="min-w-0 flex-1 basis-48 break-words text-lg font-bold">{account?.name} <span className="text-sm font-normal">{contact?.phone}</span></h2>
  <nav aria-label="Customer balance actions" className="flex flex-wrap gap-2">
   {(['Bills','Payment history','Ledger & statement','Reminders'] as const).map(s=><button key={s} type="button" aria-pressed={section===s} className={section===s?'rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white':button} onClick={()=>setSection(s)}>{s}</button>)}
  </nav></div>
  {error&&<p role="alert">{error} <button type="button" className={button} disabled={busy} onClick={()=>void refresh()}>Retry</button></p>}
  {!data&&!error&&<p role="status">Loading customer balances…</p>}
  {selected&&data&&!account&&<p className="rounded-xl bg-emerald-50 p-3 text-sm">This customer has no open bills in the current list.</p>}
  {!data?null:section==='Bills'?(!account?null:<OutstandingsView {...props} onlyCustomer={selected} showHistorical={false}/>):
   !contact||!account?<p role="alert">Customer record unavailable. Return to the list and refresh.</p>:
   section==='Reminders'?<WhatsAppReminderPanel authToken={authToken} shopId={shopId} customers={[contact]} onlyCustomer={selected} canManage={role==='Super Admin'}/>:
   contact.creditBalance!==account.recorded_balance?<p role="alert">The balance changed. Return to the list and refresh before exporting.</p>:
   <div key={section}><CustomerLedgerPanel customer={contact} settings={scoped} allowShare={!needsReview(account)} repaymentsOnly={section==='Payment history'}
    invoices={transactions.filter(t=>t.shopId===shopId&&t.customerId===selected)} payments={payments.filter(p=>p.shopId===shopId&&p.customerId===selected)}
    authToken={authToken} shopId={shopId} returnHistory={returns.history} returnHistoryError={returns.error}/></div>}
 </section>;
 const reload=<button type="button" className={button} disabled={busy} onClick={()=>void refresh()}><RefreshCw className="mr-1 inline h-4 w-4"/>{busy?'Refreshing…':'Refresh'}</button>;
 if(!data)return error?<div role="alert" className="rounded-xl bg-rose-50 p-4">{error} {reload}</div>:<p role="status">Loading customer balances…</p>;
 const today=summarizeCollections(payments.filter(p=>p.shopId===shopId&&reportDay(p.date)===data.asOf).map(p=>({...p,itemRefund:itemRefund(p,returns.history),classification:classifyCollection(p,transactions,returns.history,cheques)})));
 const rows=customerRows(data,customers,shopId,query,bucket);
 const open=(id:string,s:Section)=>{setSelected(id);setSection(s);};
 const overdue=sumMoney(data.invoices.filter(b=>b.bucket!=='Review'&&(b.overdue_days??0)>0).map(b=>b.outstanding));
 return <section className="ars-balances space-y-2">
  <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-600">Choose a customer to view bills, receive a payment or open a statement. <span className="block text-xs">Branch totals as of {data.asOf}</span></p>{reload}</div>
  <div className="ars-key-figures grid gap-2">
   {[['Total outstanding',money(data.recordedReceivable)],['Overdue (excludes bills under review)',money(overdue)],['Retained receipts today',!returns.history?'Unverified':today.reviewCount?'Review':money(today.received)],['Pending cheques',money(data.pendingCheques)],['Customers with a balance',String(data.customers.filter(a=>a.recorded_balance>0).length)]].map(([label,value],i)=>
    <div key={label} className={'min-w-0 rounded-xl border p-3 '+(i===0?'border-slate-900 bg-slate-900 text-white':'bg-white text-slate-900')}><p className="text-xs font-medium">{label}</p><p className={'mt-1 break-words text-lg font-bold tabular-nums '+(i===0?'text-amber-400':i===1?'text-rose-700':'')}>{value}</p></div>)}
  </div>
  <p className="text-xs text-slate-600">Collected today excludes refunded receipts and advance allocations. Pending cheques are not cleared payments.</p>
  <div className="space-y-2 rounded-xl border bg-white p-2">
   <div className="flex flex-wrap items-center justify-between gap-2"><label className="relative min-w-0 flex-1 basis-64"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-500"/><input type="search" aria-label="Search customers, phones or bills" placeholder="Customer, phone or bill number" value={query} onChange={e=>{setQuery(e.target.value);setLimit(30);}} className="w-full rounded-lg border py-2 pl-9 pr-2 text-sm"/></label>
   <ReportExportMenu settings={scoped} report={()=>({title:'Customer Outstandings',filename:'customer-balances-'+data.asOf,period:data.asOf+' | '+(bucket||'All ages')+' | Matching accounts, full balances',headers:['Customer','Customer ID','Outstanding (LKR)','Pending cheques (LKR)','Oldest overdue (days)','Status'],rows:rows.map(({account:a,days,review})=>[a.name,a.id,a.recorded_balance,a.pending_cheques,days,review?'Review':'Recorded']),moneyColumns:[2,3]})}/></div>
   <div className="flex flex-wrap gap-2">{['','Overdue',...data.buckets.map(b=>b.bucket).filter(b=>b!=='Overdue')].map(b=><button key={b} type="button" aria-pressed={b===bucket} onClick={()=>{setBucket(b);setLimit(30);}} className={'rounded-lg px-3 py-2 text-xs font-bold '+(colors[b]||'bg-slate-100 text-slate-800')+(b===bucket?' ring-2 ring-slate-800':'')}>{b||'All customers'}{colors[b]&&b!=='Review'?' days':''}</button>)}</div>
   <p className="text-xs text-slate-600">{rows.length} matching accounts · Full balances shown, oldest overdue bill first</p>
   {rows.slice(0,limit).map(({account:a,contact,days,review,available})=><article key={a.id} className="grid grid-cols-2 items-start gap-2 border-t py-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.5fr)]">
    <div className="min-w-0 [overflow-wrap:anywhere]"><button type="button" className="text-left font-bold text-slate-900 hover:underline" onClick={()=>open(a.id,'Bills')}>{a.name}</button><p className="text-xs text-slate-500">{contact?.phone||a.id}</p></div>
    <div className="min-w-0 text-right tabular-nums [overflow-wrap:anywhere]"><strong data-customer-balance="" className="inline-block max-w-full">{money(a.recorded_balance)}</strong>
    {a.pending_cheques>0&&<p className="text-xs text-amber-900">Reserved by cheque · {money(a.pending_cheques)}</p>}<p className="text-xs text-slate-600">{review?'Needs reconciliation':days?days+' days overdue':'No known overdue bills'}</p>{a.pending_cheques>0&&<p className="text-xs text-amber-800">Pending: {money(a.pending_cheques)}</p>}</div>
    <div className="col-span-2 flex flex-wrap gap-2 xl:col-span-1 xl:justify-end">
     <button type="button" className={button} onClick={()=>open(a.id,'Bills')}>View bills</button>
     <button type="button" className={button} onClick={()=>open(a.id,'Ledger & statement')}>Statement</button>
     {available.length>0&&<button type="button" className="rounded-lg bg-amber-400 px-3 py-2 text-sm font-bold text-slate-950" onClick={()=>available.length===1?onCollect(a.id,available[0].id):open(a.id,'Bills')}>{available.length===1?'Receive payment':'Choose bill to pay'}</button>}
    </div>
   </article>)}
   {!rows.length&&<p className="p-6 text-center text-sm text-slate-600">No matching customer balances.</p>}
   {rows.length>limit&&<button type="button" className={button} onClick={()=>setLimit(v=>v+30)}>Show more customers</button>}
  </div>
 </section>;
}
