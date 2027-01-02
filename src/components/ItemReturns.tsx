import {packDescription,stockCount} from '../utils/productPacks';
import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {SalesTransaction} from '../types';
import {reportDay} from '../utils/reporting';

type Props={launch?:object;key?:string;token:string;shopId:string;invoices:SalesTransaction[];onRefresh:()=>unknown;single?:boolean};
type Row={lineIndex:number;name:string;variant?:string;unit?:string;stockUnit?:string;factor:number;sold:number;returned:number};
type Entry={id:string;day:string;reason:string;total:number;damaged:number;refund:number;reduction:number};
type Detail={invoice:string;day:string;posted:boolean;status:string;lines:Row[];history:Entry[]|null};
type Review={review:string;summary:{total:string;payout:string;debtReduction:string;outstandingAfter:string;
  accounts:{accountId:string;amount:string;name:string}[];lines:{name:string;amount:string;restock:number;damaged:number}[]}};
const money=(v:number|string)=>'Rs. '+Number(v).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
const btn='rounded-lg border bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50';
const primary='rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50';
const field='w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-900';
const max=(r:Row)=>r.sold*r.factor-r.returned;
export function ItemReturns({launch,token,shopId,invoices,onRefresh,single}:Props){
 const [opened,open]=useState(false);
 useEffect(()=>{if(launch)open(true);},[launch]);
 const [search,find]=useState('');
 const [selected,select]=useState('');
 const [detail,setDetail]=useState<Detail>();
 const [counts,edit]=useState<Record<number,{good?:string;bad?:string}>>({});
 const [reason,setReason]=useState('');
 const [review,quote]=useState<Review>();
 const [confirmed,confirm]=useState(false);
 const [busy,wait]=useState(false);
 const [error,fail]=useState('');
 const [notice,notify]=useState('');
 const [uncertain,hold]=useState(false);
 const id=useRef(''),lock=useRef(false),dialog=useRef<HTMLDialogElement>(null);
 const available=invoices.filter(t=>t.shopId===shopId&&t.status==='Completed');
 const current=available.find(t=>t.id===selected);
 const matches=available.filter(t=>(t.invoiceNumber+' '+t.customerName).toLowerCase().includes(search.trim().toLowerCase()))
  .sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,60);
 const headers={Authorization:'Bearer '+token,'X-Shop-Id':shopId,'Content-Type':'application/json'};
 const url='/api/item-returns/'+encodeURIComponent(selected);
 const key='ars-return:'+shopId+':'+selected;
 const [revision,reload]=useState(0);
 function reset(){edit({});setReason('');quote(undefined);confirm(false);fail('');hold(false);setDetail(undefined);id.current=crypto.randomUUID()}
 function close(){
  if(lock.current)return;
  if(!notice&&!uncertain&&(reason||Object.keys(counts).length)&&!window.confirm('Discard the unrecorded return?'))return;
  dialog.current?.close();open(false);select('');find('');reset();notify('');
 }
 useEffect(()=>{if(opened)dialog.current?.showModal()},[opened]);
 useEffect(()=>{
  if(!opened||!selected)return;
  const controller=new AbortController();
  reset();
  (async()=>{
    const res=await fetch(url,{headers,cache:'no-store',signal:controller.signal});
    const data:Detail=await res.json();
    if(!res.ok||!Array.isArray(data.lines)||data.invoice!==current?.invoiceNumber)throw Error('Cannot verify invoice. Refresh and try again.');
    if(controller.signal.aborted)return;
    const saved=localStorage.getItem(key);
    if(saved){
      if(data.history?.some(h=>h.id===saved)){localStorage.removeItem(key);notify('Return recorded. Do not refund twice.');}
      else{hold(true);fail('An earlier submission is unconfirmed. Verify the account and return history before any new payout.');}
    }
    setDetail(data);
  })().catch(e=>{if(!controller.signal.aborted)fail(e.message)});
  return ()=>controller.abort();
 },[opened,selected,revision,shopId,token]);
 const rows=detail?.lines.filter(r=>max(r)>0)||[];
 const items=rows.map(r=>{
   const c=counts[r.lineIndex],good=Number(c?.good||0),damaged=Number(c?.bad||0);
   return {lineIndex:r.lineIndex,baseQuantity:good+damaged,damaged};
 }).filter(r=>r.baseQuantity>0);
 const invalid=rows.some(r=>{const c=counts[r.lineIndex];return [c?.good,c?.bad].some(s=>s&&!/^\d+$/.test(s))||Number(c?.good||0)+Number(c?.bad||0)>max(r)});
 const refund=Number(review?.summary.payout)>0;
 async function submit(){
   if(lock.current||!current||!detail?.posted||!items.length||invalid||!reason.trim()||uncertain||notice||review&&!confirmed)return;
   lock.current=true;wait(true);fail('');
   let submitted=false;
   try{
    if(review){
      if(localStorage.getItem(key)&&localStorage.getItem(key)!==id.current)throw Error('Check the prior submission before proceeding.');
      localStorage.setItem(key,id.current);
      submitted=true;
    }
    const res=await fetch(url+(review?'/record':'/review'),{method:'POST',headers,body:JSON.stringify({items,reason,id:id.current,review:review?.review,confirmed})});
    const data=await res.json();
    if(!res.ok){
      if(submitted&&data.rejected===true){
        localStorage.removeItem(key);submitted=false;quote(undefined);confirm(false);
      }
      throw Error(data.error||'Could not check the invoice.');
    }
    if(!review){
      if(!data.review||!data.summary)throw Error('Return details changed. Refresh the invoice.');
      quote(data);confirm(false);
    }else{
      if(data.id!==id.current)throw Error('Check the recorded return.');
      localStorage.removeItem(key);
      notify(data.warning||(data.replayed?'Already recorded. Do not issue a second refund.':refund?'Return recorded. Issue the approved refund once and check the receipt.':'Return recorded. Stock and accounts updated.'));
      quote(undefined);
      reload(n=>n+1);
      void Promise.resolve(onRefresh()).catch(()=>notify('Recorded. Refresh the main window to see the updated balances.'));
    }
   }catch(e){
     if(submitted){hold(true);fail('Result unconfirmed. Check the saved return before repeating any payment.');}
     else fail(e instanceof Error?e.message:'Could not check the return.');
   }finally{lock.current=false;wait(false)}
 }
 return <>
  <button type="button" className={single?btn:primary} onClick={()=>{if(single)select(invoices[0].id);open(true)}}>{single?'Return items':'Sales returns'}</button>
  {opened&&createPortal(<dialog ref={dialog} aria-label="Sales returns" onCancel={e=>{e.preventDefault();close()}}
    className="m-auto w-[min(94vw,54rem)] max-h-[92vh] rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
   <div className="flex max-h-[92vh] flex-col text-sm">
    <header className="flex items-center justify-between gap-4 border-b border-t-4 border-t-teal-700 px-5 py-3">
     <div><p className="text-xs font-bold uppercase tracking-wider text-teal-700">Sales returns</p>
      <h2 className="text-lg font-bold">{current?current.invoiceNumber+' · '+current.customerName:'Find a billed item'}</h2>
      {current&&<p>{reportDay(current.date)} · {current.paymentMethod} · {money(current.total)}</p>}</div>
     <button type="button" className={btn} disabled={busy} onClick={close}>Close</button>
    </header>
    <div className="min-h-0 space-y-3 overflow-y-auto p-5">
    {!selected?<><label className="block font-semibold">Invoice number or customer<input className={field} value={search} onChange={e=>find(e.target.value)} placeholder="Search completed invoices"/></label>
     {!matches.length&&<p>No matching invoices.</p>}
     {matches.map(t=><button type="button" className="flex w-full flex-wrap items-center gap-3 rounded-lg border p-3 hover:bg-slate-50" key={t.id} onClick={()=>select(t.id)}>
       <strong>{t.invoiceNumber}</strong><span>{reportDay(t.date)}</span><span>{t.customerName}</span><strong className="ml-auto">{money(t.total)}</strong></button>)}</>:
     !detail?!error&&<p>Checking the invoice and prior returns…</p>:<>
      {notice&&<p role="status" className="rounded-lg bg-teal-50 p-3 font-semibold text-teal-900">{notice}</p>}
      {detail.history?.map(h=><div key={h.id} className="rounded-lg bg-slate-50 p-3"><strong>{h.day} · Returned {money(h.total)}</strong> · {h.reason}
       <p>Debt reduced {money(h.reduction)} · Refunded {money(h.refund)} · Damaged {h.damaged}</p></div>)}
      {!current||detail.status!=='Completed'?<p>This invoice is unavailable.</p>:!detail.posted?<p>This invoice has no active sale journal. Item returns need a verified opening and sale in the ledger.</p>:
       !rows.length?<p>All units have been returned.</p>:uncertain||notice?null:review?<div className="space-y-3">
        <h3 className="font-bold">Review return · {money(review.summary.total)}</h3>
        {review.summary.lines.map((r,n)=><p key={n} className="rounded-lg border p-3"><strong>{r.name} · {money(r.amount)}</strong><br/>Restock {r.restock} · Damaged {r.damaged}</p>)}
        <div className="grid gap-2 rounded-lg bg-slate-900 p-4 text-white sm:grid-cols-3">
         <span>Debt reduction<br/><b>{money(review.summary.debtReduction)}</b></span>
         <span>Invoice balance after<br/><b>{money(review.summary.outstandingAfter)}</b></span>
         <span>Refund due<br/><b className="text-amber-300">{money(review.summary.payout)}</b></span>
        </div>
        {review.summary.accounts.map(a=><p className="font-bold" key={a.accountId}>{a.name} · {money(a.amount)}</p>)}
        <p>{reason}</p>
        <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>confirm(e.target.checked)}/>
         {refund?'I inspected the goods and approve this refund. Wait for confirmation before paying out. ARS records the refund without transferring money.':'I checked the goods and confirm the debt reduction. No cash is due.'}</label>
       </div>:<>
        <p>Enter the units received in each condition. Damaged units are written off and stay out of sellable stock.</p>
        {rows.map(r=><div key={r.lineIndex} className="grid items-center gap-3 rounded-xl border bg-slate-50 p-3 sm:grid-cols-[1fr_7rem_7rem]">
         <div><strong>{r.name} {r.variant}</strong><p>Sold {stockCount(r.sold,r.unit)} · Returned {stockCount(r.returned,r.stockUnit||(r.factor===1?r.unit:undefined))}</p>
          {r.factor>1&&<p>{packDescription(r.unit||'pack',r.factor,r.stockUnit)}</p>}
          <p className="font-semibold text-teal-800">Available to return {stockCount(max(r),r.stockUnit||(r.factor===1?r.unit:undefined))}</p></div>
         {(['good','bad'] as const).map(k=><label key={k}>{k==='good'?'Restock':'Damaged'}<input type="number" min="0" max={max(r)} placeholder="0" className={field} value={counts[r.lineIndex]?.[k]??''} disabled={busy}
          onChange={e=>edit({...counts,[r.lineIndex]:{...counts[r.lineIndex],[k]:e.target.value}})}/></label>)}
        </div>)}
        <label className="block font-semibold">Reason for return<input className={field} disabled={busy} maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></label>
       </>}
     </>}
    </div>
    <footer className="flex flex-wrap items-center justify-end gap-2 border-t bg-slate-50 px-5 py-3">
     <span role="alert" className="mr-auto max-w-lg text-rose-800">{error||(invalid?'Check quantities against the remaining units.':'')}</span>
     {uncertain?<><button className={btn} type="button" disabled={busy} onClick={()=>reload(n=>n+1)}>Check saved return</button>
      <button className={btn} type="button" disabled={busy} onClick={()=>{
        const prior=localStorage.getItem(key);
        if(!prior||!window.confirm('Only retry if the return is missing from history and no payout was made. Reuse the original request number?'))return;
        id.current=prior;hold(false);fail('');quote(undefined);confirm(false);
      }}>Review same request</button></>:
      !notice&&current&&detail?.posted&&rows.length>0&&<>
       {review&&<button type="button" className={btn} disabled={busy||confirmed} onClick={()=>quote(undefined)}>Edit</button>}
       <button type="button" className={primary} disabled={busy||invalid||!items.length||!reason.trim()||!!review&&!confirmed} onClick={()=>void submit()}>{busy?'Checking…':review?'Record return':'Review return'}</button>
      </>}
    </footer>
   </div>
  </dialog>,document.body)}
 </>;
}
