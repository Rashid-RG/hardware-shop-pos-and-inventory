import {ItemReturns} from './ItemReturns';
import React,{useEffect,useRef,useState} from 'react';
import type {Product,SalesTransaction,StoreSettings} from '../types';
import {workflows,nextStates,countedBalance,type RegisterItem,type Kind} from '../utils/shopRegister';
import {measures} from '../utils/hardwareSales';
import {reportDay} from '../utils/reporting';
import {ReportExportMenu} from './ReportExportMenu';
import {useWorkCopy} from './WorkRecovery';
import FinancialProfitPanel from './FinancialProfitPanel';

const links=[
 ['pos','Paper bill'],['purchases','Supplier bill'],['accounting','Expenses & transfers'],
 ['outstandings','Opening balances'],['customers','Customer payment']
] as const;
type Props={
 authToken:string;shopId:string;products:Product[];transactions:SalesTransaction[];settings:StoreSettings;
 onRefresh:()=>unknown;navigate:(tab:typeof links[number][0])=>void;
};
function blank(kind:Kind='Stock count'){
 return {kind,id:crypto.randomUUID(),day:reportDay(new Date()),reference:'',due:'',note:'',invoiceId:'',
  productId:'',variantId:'',expected:-1,quantity:'',serial:'',driver:'',vehicle:''};
}
const field='block w-full mt-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const button='rounded-md border px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50';
const primary='rounded-md bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700 disabled:opacity-50';

export default function ShopRegister({authToken,shopId,products,transactions,settings,onRefresh,navigate}:Props){
 const [form,setForm]=useState(()=>blank()),[busy,setBusy]=useState(false),[review,setReview]=useState(false);
 const [records,setRecords]=useState<RegisterItem[]>([]),[search,setSearch]=useState(''),[filter,setFilter]=useState('');
 const [message,setMessage]=useState(''),[loadError,setLoadError]=useState(''),[page,setPage]=useState(0);
 const [revision,reload]=useState(0),[profit,setProfit]=useState(false),[find,setFind]=useState('');
 const [change,setChange]=useState({id:'',version:0,status:'',note:''});
 const lock=useRef(false);
 const {kind}=form,today=reportDay(new Date()),stock=kind==='Stock count'||kind==='Damage',linked=kind==='Delivery'||kind==='Warranty';
 const headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'};
 const dirty=!!(form.reference||form.note||form.productId||form.invoiceId||form.due||form.serial||form.driver||form.vehicle||form.quantity);
 const finish=useWorkCopy('Shop record',true,{form,shopId},saved=>{
  if(saved.shopId!==shopId||!saved.form||!Object.hasOwn(workflows,saved.form.kind))return false;
  setForm(saved.form);setReview(false);
 },busy,dirty);
 const finishChange=useWorkCopy('Record progress',true,{change,shopId},saved=>{
  if(saved.shopId!==shopId||!saved.change?.id)return false;
  setChange(saved.change);
 },busy,!!change.note);
 useEffect(()=>{
  const controller=new AbortController();
  setLoadError('');
  fetch('/api/shop-register',{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId},signal:controller.signal,cache:'no-store'})
   .then(async r=>{if(!r.ok)throw Error();const data=await r.json();if(!controller.signal.aborted)setRecords(data);})
   .catch(()=>{if(!controller.signal.aborted)setLoadError('Register unavailable. Refresh before entering a duplicate.');});
  return ()=>controller.abort();
 },[authToken,shopId,revision]);
 const update=(patch:Partial<typeof form>)=>{setForm({...form,...patch});setReview(false);};
 const bills=transactions.filter(b=>b.shopId===shopId&&b.status==='Completed');
 const bill=bills.find(b=>b.id===form.invoiceId);
 const choices=stock?products.filter(p=>p.shopId===shopId&&p.status!=='Inactive').flatMap(p=>{
  const unit=p.saleRules?.measure?measures[p.saleRules.measure].base:p.sharedStockUnits?.baseUnit||'units';
  return p.variants?.length?p.variants.map(v=>({productId:p.id,variantId:v.id,expected:v.quantity,label:p.name+' · '+v.name+' · '+v.sku+' ('+v.unit+')'})):
   [{productId:p.id,variantId:'',expected:p.quantity,label:p.name+' · '+p.sku+' ('+unit+')'}];
 }):(bill?.items||[]).map(i=>({productId:i.productId,variantId:i.variantId||'',expected:-1,label:i.productName+' '+(i.variantName||'')}));
 const selected=choices.findIndex(o=>o.productId===form.productId&&o.variantId===form.variantId);
 const matches=(text:string)=>text.toLowerCase().includes(find.trim().toLowerCase());
 const filtered=records.filter(r=>(!filter||r.kind===filter)&&JSON.stringify(r).toLowerCase().includes(search.trim().toLowerCase()));
 const active=records.find(r=>r.id===change.id);
 const overdue=(r:RegisterItem)=>r.due&&r.due<today&&nextStates(r.kind,r.status).length>0;
 async function save(progress:boolean){
  if(lock.current)return;
  lock.current=true;setBusy(true);setMessage('');
  try{
   const payload=progress?change:{...form,quantity:stock?Number(form.quantity):undefined};
   const response=await fetch('/api/shop-register',{method:'POST',headers,body:JSON.stringify(payload)});
   const saved=await response.json();
   if(!response.ok){setMessage(saved.error||'Review this record.');setReview(false);return;}
   if(progress){finishChange();setChange({id:'',version:0,status:'',note:''});}
   else{finish();setForm(blank(kind));setReview(false);setFind('');}
   setPage(0);setFilter('');setSearch('');reload(n=>n+1);
   setMessage(saved.warning||('Saved '+saved.entry.reference+' · '+saved.entry.status));
   if(!progress&&stock&&!saved.warning){
    try{await onRefresh();}catch{setMessage('Stock saved. Refresh inventory before the next count.');}
   }
  }catch{setMessage('Save unconfirmed. Refresh and check the reference before retrying.');}
  finally{lock.current=false;setBusy(false);}
 }
 function submit(e:React.FormEvent){
  e.preventDefault();setMessage('');
  if(stock){
   if(selected<0||choices[selected].expected!==form.expected){setMessage('Stock changed. Select the item again and recount.');setReview(false);return;}
   try{countedBalance(form.expected,form.expected,Number(form.quantity),kind);}
   catch(error){setMessage((error as Error).message);return;}
   if(!review){setReview(true);return;}
  }
  void save(false);
 }
 const report=()=>({title:'Shop register',period:(filter||'All records')+' · '+today,filename:'ars-register-'+today,
  headers:['Day','Type','Reference','Status','Due','Invoice','Product','Serial','Driver','Vehicle','Before','After','Recorded by','Notes'],
  rows:filtered.map(r=>[r.day,r.kind,r.reference,r.status,r.due,r.invoice,r.product,r.serial,r.driver,r.vehicle,r.before??'',r.after??'',r.actor,r.history.map(h=>h.status+' · '+h.note).join(' / ')])});
 return <div className="space-y-4 p-4 text-sm text-slate-800">
  <section className="rounded-xl bg-slate-900 p-4 text-white">
   <h2 className="text-lg font-semibold">Manual Entry Center</h2>
   <p className="mb-3 text-slate-300">Enter each transaction once. For a handwritten sale, add the paper number and original date at bill review. Sales post today.</p>
   <div className="flex flex-wrap gap-2">{links.map(([tab,label])=><button key={tab} type="button" onClick={()=>navigate(tab)} className="rounded-md bg-white/10 px-3 py-2 hover:bg-white/20">{label} →</button>)}
    <ItemReturns token={authToken} shopId={shopId} invoices={transactions} onRefresh={onRefresh}/>
    <button type="button" className="rounded-md bg-amber-300 px-3 py-2 text-slate-900" onClick={()=>setProfit(!profit)}>{profit?'Hide profit report':'Profit by billing price'}</button>
   </div>
  </section>
  {profit&&<FinancialProfitPanel {...{authToken,shopId,settings}} correctionRevision={revision}/>}
  {(message||loadError)&&<div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3">{message} {loadError}</div>}
  <div className="grid gap-4 xl:grid-cols-[23rem_1fr]">
   <form onSubmit={submit} className="self-start rounded-xl border bg-white p-4">
    <fieldset disabled={busy} className="space-y-3">
     <label className="block font-semibold">New record<select className={field} value={kind} disabled={dirty} onChange={e=>{setForm(blank(e.target.value as Kind));setFind('');setReview(false);}}>
      {Object.keys(workflows).map(k=><option key={k}>{k}</option>)}</select></label>
     <div className="grid grid-cols-2 gap-2">
      <label>Reference<input required maxLength={80} className={field} value={form.reference} onChange={e=>update({reference:e.target.value})}/></label>
      <label>Record date<input required type="date" max={today} className={field} value={form.day} onChange={e=>update({day:e.target.value})}/></label>
     </div>
     {stock&&<p className="text-xs text-slate-600">With accounting active, differences post today at stored cost against operating expenses. Use purchases for supplier receipts.</p>}
     {(stock||linked)&&<input type="search" aria-label="Filter choices" className={field} placeholder={linked?'Find invoice or customer':'Find product or SKU'} value={find} onChange={e=>setFind(e.target.value)}/>}
     {linked&&<label className="block">Completed invoice<select className={field} required value={form.invoiceId} onChange={e=>update({invoiceId:e.target.value,productId:'',variantId:''})}>
      <option value="">Select invoice</option>{bills.filter(b=>b===bill||matches(b.invoiceNumber+' '+b.customerName)).map(b=><option key={b.id} value={b.id}>{b.invoiceNumber} · {b.customerName}</option>)}</select></label>}
     {(stock||kind==='Warranty')&&<label className="block">Item<select className={field} required value={selected<0?'':selected} onChange={e=>{
      const item=choices[Number(e.target.value)];
      update(e.target.value===''?{productId:'',variantId:'',expected:-1}:{productId:item.productId,variantId:item.variantId,expected:item.expected});
     }}><option value="">Select item</option>{choices.map((o,i)=>(linked||i===selected||matches(o.label))&&<option key={i} value={i}>{o.label}</option>)}</select></label>}
     {stock&&<label className="block">{kind==='Damage'?'Damaged quantity':'Physical count'} {selected>=0&&' · On hand '+form.expected}
      <input type="number" min={kind==='Damage'?1:0} step={1} max={2147483647} className={field} required value={form.quantity} onChange={e=>update({quantity:e.target.value})}/></label>}
     {linked&&<label className="block">{kind==='Warranty'?'Warranty expiry':'Delivery due'}<input type="date" min={form.day} required className={field} value={form.due} onChange={e=>update({due:e.target.value})}/></label>}
     {kind==='Warranty'&&<label className="block">Serial number<input required maxLength={120} className={field} value={form.serial} onChange={e=>update({serial:e.target.value})}/></label>}
     {kind==='Delivery'&&<div className="grid grid-cols-2 gap-2"><label>Driver<input required maxLength={100} className={field} value={form.driver} onChange={e=>update({driver:e.target.value})}/></label><label>Vehicle<input required maxLength={60} className={field} value={form.vehicle} onChange={e=>update({vehicle:e.target.value})}/></label></div>}
     <label className="block">{kind==='Delivery'?'Address and instructions':'Reason or notes'}<textarea required maxLength={500} className={field} value={form.note} onChange={e=>update({note:e.target.value})}/></label>
     {stock&&review&&<p role="status" className="rounded bg-amber-50 p-3">Stock will change today from {form.expected} to {kind==='Damage'?form.expected-Number(form.quantity):Number(form.quantity)}. Check the item and unit before confirming.</p>}
     <div className="flex gap-2"><button className={primary}>{stock?review?'Confirm stock':'Review stock':'Save record'}</button>
      {dirty&&<button type="button" className={button} onClick={()=>{setForm(blank(kind));setFind('');setReview(false);}}>Clear form</button>}</div>
    </fieldset>
   </form>
   <section className="min-w-0 space-y-3 rounded-xl border bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Shop records · {filtered.length}</h3>
     <button type="button" className={button} onClick={()=>{reload(n=>n+1);void onRefresh();}}>Refresh</button>
     {!!filtered.length&&<ReportExportMenu settings={{...settings,activeShopId:shopId}} report={report}/>}</div>
    <div className="flex gap-2"><input type="search" className={field} value={search} placeholder="Search references, serials or notes" aria-label="Search register" onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
     <select className="mt-1 rounded border p-2" aria-label="Filter records" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="">All types</option>{Object.keys(workflows).map(k=><option key={k}>{k}</option>)}</select></div>
    {change.id&&<form className="space-y-2 rounded border bg-slate-50 p-3" onSubmit={e=>{e.preventDefault();void save(true);}}>
     <strong>Update {active?.reference}</strong>
     <select aria-label="Next status" className={field} required value={change.status} onChange={e=>setChange({...change,status:e.target.value})}>{active&&nextStates(active.kind,active.status).map(o=><option key={o}>{o}</option>)}</select>
     <input required className={field} placeholder="Progress, quantities or proof of delivery" maxLength={500} value={change.note} onChange={e=>setChange({...change,note:e.target.value})}/>
     <button disabled={busy||active?.version!==change.version} className={primary}>Save progress</button> <button disabled={busy} className={button} type="button" onClick={()=>setChange({id:'',version:0,status:'',note:''})}>Cancel</button>
     {active&&active.version!==change.version&&<p>Record changed. Check its history and reopen.</p>}
    </form>}
    {!filtered.length&&!loadError&&<p className="py-6 text-slate-500">No matching records.</p>}
    {filtered.slice(page*10,page*10+10).map(r=><article className="break-words border-t pt-3" key={r.id}>
     <div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.kind} · {r.reference}</strong><span className="rounded bg-slate-100 px-2 py-1">{r.status}</span></div>
     <p>{[r.day,r.invoice,r.product,r.serial,r.driver,r.vehicle].filter(Boolean).join(' · ')} {r.before!==undefined&&<strong>{r.before} → {r.after}</strong>}</p>
     {r.journal&&<p className="text-xs text-teal-800">Inventory {Number(r.after)>Number(r.before)?'gain':'loss'} · Rs. {r.journal.value} · Posted {r.journal.postingDate} · {r.journal.journalId}</p>}
     {r.due&&<p className={overdue(r)?'text-red-700':''}>{r.kind==='Warranty'?'Warranty until':'Due'} {r.due}</p>}
     <p className="text-slate-600">{r.history.at(-1)?.note}</p>
     <details><summary className="cursor-pointer py-1 text-xs">History ({r.history.length})</summary>{r.history.map((h,i)=><p key={i} className="py-1">{reportDay(h.at)} · {h.actor} · {h.status} · {h.note}</p>)}</details>
     {!!nextStates(r.kind,r.status).length&&<button type="button" className={button} disabled={!!change.id||busy} onClick={()=>setChange({id:r.id,version:r.version,status:nextStates(r.kind,r.status)[0],note:''})}>Update status</button>}
    </article>)}
    {filtered.length>10&&<div className="flex justify-between"><button className={button} disabled={!page} onClick={()=>setPage(page-1)}>Previous</button><button className={button} disabled={(page+1)*10>=filtered.length} onClick={()=>setPage(page+1)}>Next</button></div>}
   </section>
  </div>
 </div>;
}
