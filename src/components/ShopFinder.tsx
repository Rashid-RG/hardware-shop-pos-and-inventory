import {ItemReturns} from './ItemReturns';
import {readCheckoutPaymentSummary} from '../utils/mixedCheckout';
import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
import {ArrowRight,Boxes,FileText,Search,UserRound,X,LayoutGrid,ArrowLeft} from 'lucide-react';
import {findEntries,rupees,type FindMode,type Destination,type SearchRecord} from '../utils/shopFinder';
import {readArsPdf} from '../utils/verifiedPdf';
import {savedInvoiceLinePricing} from '../utils/invoiceTotals';
import {reportDay} from '../utils/reporting';
import type {SalesTransaction} from '../types';

export const FinderContext=createContext<((mode:FindMode,id?:string)=>void)|null>(null);
export function InvoiceCopyLink({id}:{id:string}){
  const open=useContext(FinderContext);
  return open?<button type="button" className="ars-outline" onClick={()=>open('invoices',id)}>View or download copy</button>:null;
}
const modes={all:'Search shop',payment:'Receive payment',stock:'Check stock',low:'Low and out of stock',invoices:'Find invoice'};
const prompts={all:'Name, invoice, order, quote, shipment, cheque or task',payment:'Customer name or phone',stock:'Product, SKU, barcode or shelf',low:'Product, SKU or shelf',invoices:'Invoice number, customer or phone'};
const icons={stock:Boxes,invoice:FileText,customer:UserRound,task:LayoutGrid};

type Props=Parameters<typeof findEntries>[0]&{
  onReturnRefresh?:()=>unknown;token:string; mode:FindMode; initialId?:string; close:()=>void; shopName:string;
  openRecord?:(task:SearchRecord['task'],id:string,reference:string)=>void;
  go:(tab:string,target?:Destination)=>void;
};
export function ShopFinder(p:Props){
  const dialog=useRef<HTMLDialogElement>(null), input=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState(''),[selected,select]=useState(p.initialId),[limit,setLimit]=useState(30);
  const [mode,setMode]=useState(p.mode);
  const [busy,setBusy]=useState(false);
  const tx=selected&&p.allowed.includes('reports')?p.transactions.find(t=>t.shopId===p.shop&&t.id===selected):null;
  const transactions=React.useMemo(()=>p.allowed.includes('reports')?p.transactions.filter(t=>t.shopId===p.shop)
    .sort((a,b)=>String(b.date).localeCompare(String(a.date))):[],[p.transactions,p.shop,p.allowed]);
  const [records,setRecords]=useState<SearchRecord[]>([]);
  const [partial,setPartial]=useState('');
  const withRegister=mode==='all'&&query.trim().length>=2;
  const cheques=p.allowed.includes('outstandings'),shipping=p.allowed.includes('shipments');
  useEffect(()=>{
    setRecords([]);setPartial('');
    if(!withRegister||!p.shop||!p.token||(!cheques&&!shipping))return;
    const c=new AbortController();
    const registers:[SearchRecord['task'],string,string][]=[];
    if(cheques)registers.push(['incoming','/api/customer-cheques','Customer cheque'],['outgoing','/api/supplier-cheques','Supplier cheque']);
    if(shipping)registers.push(['shipment','/api/ars/import-shipments','Shipment']);
    const timer=setTimeout(()=>registers.forEach(async ([task,url,label])=>{
      try{
        const response=await fetch(url,{headers:{Authorization:'Bearer '+p.token,'X-Shop-Id':p.shop},signal:c.signal,cache:'no-store'});
        if(!response.ok)throw Error();
        const items=await response.json();
        const hits:SearchRecord[]=items.flatMap((r:any)=>{
          const reference=task==='shipment'?r.shipment_reference:r.chequeNumber;
          if((r.shop_id??r.shopId)!==p.shop||typeof reference!=='string'||typeof r.id!=='string')return [];
          return [{task,shop:p.shop,recordId:r.id,reference,detail:[label,r.customerName||r.supplierName||r.supplier_name,r.status].filter(Boolean).join(' · ')}];
        });
        if(!c.signal.aborted)setRecords(old=>[...old,...hits]);
      }catch{if(!c.signal.aborted)setPartial('Some registers are unavailable. Results may be incomplete.');}
    }),180);
    return ()=>{clearTimeout(timer);c.abort();};
  },[p.shop,p.token,withRegister,cheques,shipping]);
  const entries=React.useMemo(()=>selected?[]:findEntries({...p,transactions,records},mode,query),[records,p.orders,p.quotes,selected,query,mode,p.shop,p.customers,transactions,p.products,p.allowed,p.names]);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useEffect(()=>{
    if(selected)dialog.current?.querySelector<HTMLElement>('h2')?.focus();
    else input.current?.focus();
  },[selected,mode]);
  function back(){
    if(busy)return;
    if(selected&&!p.initialId)select(undefined);
    else p.close();
  }
  function choose(entry:typeof entries[number]){
    if(entry.kind==='invoice'){select(entry.id);return;}
    if(entry.id==='task/receive'&&entry.kind==='task'){setMode('payment');setQuery('');setLimit(30);return;}
    // Remove this modal before the ordinary navigation guard inspects open editors.
    dialog.current?.close();
    if(entry.record&&p.openRecord){p.openRecord(entry.record.task,entry.record.recordId,entry.record.reference);return;}
    if(entry.kind==='task')p.go(entry.id);
    else {
      const tab=entry.kind==='customer'?'customers':'inventory';
      p.go(tab,{tab,id:entry.id,payment:mode==='payment'});
    }
  }
  return <dialog ref={dialog} aria-labelledby="finder-title" className="ars-finder"
    onCancel={e=>{e.preventDefault();back();}} onKeyDown={e=>{
      e.stopPropagation();
      if(!['ArrowDown','ArrowUp'].includes(e.key)||selected||e.nativeEvent.isComposing)return;
      const rows=Array.from(dialog.current!.querySelectorAll<HTMLElement>('[data-hit]'));
      const index=rows.indexOf(document.activeElement as HTMLElement);
      if(index===-1&&e.target!==input.current)return;
      e.preventDefault();
      (rows[index+(e.key==='ArrowUp'?-1:1)]||input.current)?.focus();
    }}>
    <div className="ars-finder-head">
      {selected&&!p.initialId&&<button type="button" disabled={busy} onClick={back} aria-label="Back to results"><ArrowLeft size={19}/></button>}
      <div className="flex-1 min-w-0"><p className="text-xs text-slate-300 truncate">{p.shopName}</p>
        <h2 tabIndex={-1} id="finder-title" className="font-bold text-lg break-words">{selected?tx?.invoiceNumber||'Invoice unavailable':modes[mode]}</h2></div>
      <button type="button" aria-label="Close search" disabled={busy} onClick={p.close}><X size={20}/></button>
    </div>
    {selected?tx?<SavedSale onReturnRefresh={p.onReturnRefresh} tx={tx} shop={p.shop} token={p.token} busy={busy} setBusy={setBusy}/>:
      <p className="p-5">This invoice is no longer available in this shop.</p>:<>
      <label className="flex items-center gap-3 p-4 border-b"><Search size={18}/>
        <input ref={input} type="search" className="flex-1 min-w-0 p-1 text-base" aria-label={prompts[mode]} placeholder={prompts[mode]}
          value={query} onChange={e=>{setQuery(e.target.value);setLimit(30);}}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&entries.length){e.preventDefault();choose(entries[0]);}}}/>
      </label>
      {p.mode==='all'&&mode!=='payment'&&<div className="flex flex-wrap gap-1 px-4 pt-2">
        {(['all','invoices','stock'] as const).filter(m=>m==='all'||p.allowed.includes(m==='stock'?'inventory':'reports')).map(m=>
          <button key={m} className="ars-outline" aria-pressed={mode===m} onClick={()=>{setMode(m);setLimit(30);}}>{m==='all'?'All':modes[m]}</button>)}</div>}
      <p role="status" className="px-4 py-2 text-xs font-medium text-slate-600">{mode==='payment'?'Customers with outstanding balances · ':''}{entries.length} {entries.length===1?'result':'results'}</p>
      <div className="ars-hits" key={mode+query}>
        {partial&&<p role="status" className="p-2 text-xs text-amber-900">{partial}</p>}
          {entries.slice(0,limit).map(entry=>{
          const Icon=icons[entry.kind];
          return <button data-hit key={entry.kind+entry.id} type="button" onClick={()=>choose(entry)}>
            <Icon size={18}/><span className="min-w-0 flex-1 break-words"><strong>{entry.label}</strong><small>{entry.detail}</small></span>
            <span className="text-xs capitalize">{entry.record?'Open':mode==='payment'?'Receive':entry.kind}</span><ArrowRight size={14}/>
          </button>;
        })}
        {!entries.length&&<p className="p-5 text-sm">{query?'No matches. Try a shorter name or number.':mode==='payment'?'No outstanding customer balances.':'No matching records for this shop.'}</p>}
        {entries.length>limit&&<button onClick={()=>setLimit(n=>n+30)}>Show more results</button>}
      </div>
    </>}
  </dialog>;
}

function SavedSale({tx,shop,token,busy,setBusy,onReturnRefresh}:{onReturnRefresh?:()=>unknown;tx:SalesTransaction;shop:string;token:string;busy:boolean;setBusy:(v:boolean)=>void}){
  const paid=readCheckoutPaymentSummary(tx.wholesaleMeta?.checkoutPaymentSummary,tx.total);
  const [message,setMessage]=useState(''), lock=useRef(false);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function copy(){
    if(lock.current||!token||!shop||tx.shopId!==shop)return;
    lock.current=true;setBusy(true);setMessage('');
    const abort=new AbortController();
    controller.current=abort;
    const timeout=setTimeout(()=>abort.abort(),30000);
    const url='/api/transactions/'+encodeURIComponent(tx.id);
    const headers={Authorization:'Bearer '+token,'X-Shop-Id':shop,'Content-Type':'application/json'};
    const options={headers,signal:abort.signal};
    try{
      const audit=await fetch(url+'/print',{...options,method:'POST',body:JSON.stringify({copyType:'Duplicate Copy',reason:'Saved invoice PDF'})});
      if(!audit.ok)throw Error();
      const {printLog:log,printSummary:summary}=await audit.json();
      if(log.shopId!==shop||log.transactionId!==tx.id||log.invoiceNumber!==tx.invoiceNumber||!log.printSequence)throw Error();
      const query=new URLSearchParams({paper:'A4',copyType:log.copyType,printSequence:String(log.printSequence),
        printedAt:log.printedAt,printedBy:log.printedBy,watermark:summary.watermarkText,secondaryWatermark:summary.secondaryWatermarkText||''});
      const blob=await readArsPdf(await fetch(url+'/pdf?'+query,options));
      if(abort.signal.aborted)return;
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);a.download=tx.invoiceNumber+'.pdf';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      setMessage(log.copyType+' · Print record '+log.printSequence+' saved. Check Downloads.');
    }catch{
      setMessage('Download unconfirmed. Check Downloads and print history before trying again. The sale is already saved.');
    }finally{clearTimeout(timeout);lock.current=false;setBusy(false);}
  }
  return <div className="p-4 overflow-auto text-sm space-y-4">
    <div><strong>{tx.customerName||'Walk-in'}</strong><p>{reportDay(tx.date)} · {tx.paymentMethod} · {tx.status||'Recorded'} {tx.wholesaleMeta?.billingMode&&<span className="capitalize">· {tx.wholesaleMeta.billingMode}</span>}</p></div>
    <div className="overflow-x-auto"><table className="w-full text-right tabular-nums"><thead><tr><th className="text-left">Item / unit</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
      <tbody>{tx.items.map((item,i)=><tr key={i}><td className="text-left">{[item.productName,item.variantName,item.sellingUnitLabel||item.variantUnit].filter(Boolean).join(' · ')}</td>
        <td>{item.quantity}</td><td>{rupees(item.sellingPrice)}</td><td>{rupees(savedInvoiceLinePricing(item,tx.wholesaleMeta?.lineMathVersion).lineTotal)}</td></tr>)}</tbody></table></div>
    <div className="flex flex-wrap justify-between gap-2 text-base font-bold"><span>Original invoice total</span>{rupees(tx.total)}</div>
    {paid&&<dl className="grid grid-cols-[1fr_auto] gap-1 text-sm tabular-nums">
      <dt>Received at issue</dt><dd className="text-right">{rupees(paid.cash+paid.bankTransfer)}</dd>
      <dt>Outstanding at issue</dt><dd className="text-right">{rupees(paid.outstandingAtIssue)}</dd>
      {paid.pendingCheques>0&&<><dt>Included pending cheques</dt><dd className="text-right">{rupees(paid.pendingCheques)}</dd></>}
    </dl>}
    <p className="text-xs text-slate-600">Includes invoice charges, discounts and tax. Open the customer account for payments, returns and current outstandings.</p>
    <div className="border-t pt-3 space-y-2">
      <button className="ars-primary" type="button" disabled={busy} onClick={copy}>{busy?'Preparing PDF…':'Download A4 PDF'}</button>
      {onReturnRefresh&&!busy&&tx.status==='Completed'&&<span className="ml-2"><ItemReturns token={token} shopId={shop} invoices={[tx]} single onRefresh={onReturnRefresh}/></span>}
      <p className="text-xs">Downloads are recorded in print history. The first copy is marked original.</p>
      <p role="status">{message}</p>
    </div>
  </div>;
}
