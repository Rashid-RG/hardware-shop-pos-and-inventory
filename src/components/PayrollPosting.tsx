import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
import {AccountingEditorModal} from './AccountingEditorModal';
type Account={id:string;name:string;kind:'Bank'|'Office Cash'};
type Options={enabled:boolean;day:string;accounts:Account[]};
type Scope={shopId:string;authToken:string;options:Options;success:(message:string)=>void};
const Context=createContext<Scope|null>(null);
export function PostingScope({shopId,authToken,children}:{shopId:string;authToken:string;children:React.ReactNode}){
 const [options,setOptions]=useState<Options|null>(null),[error,setError]=useState(''),[revision,refresh]=useState(0),[message,setMessage]=useState('');
 useEffect(()=>{
  const c=new AbortController();
  setOptions(null);setError('');
  fetch('/api/ars/payroll/posting-options',{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId},cache:'no-store',signal:c.signal})
   .then(async r=>{
    const d=await r.json();
    if(!r.ok||typeof d.enabled!=='boolean'||!Array.isArray(d.accounts)||!/^\d{4}-\d\d-\d\d$/.test(d.day))throw Error();
    if(!c.signal.aborted)setOptions(d);
   }).catch(()=>{if(!c.signal.aborted)setError('Could not check posting access.');});
  return ()=>c.abort();
 },[shopId,authToken,revision]);
 return <Context.Provider value={options?.enabled?{shopId,authToken,options,success:setMessage}:null}>
  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-sm">
   <span>{error||(options?options.enabled?'Ledger active · '+options.day:'Ledger inactive · You can prepare and review payroll. Posting requires verified opening balances.':'Checking accounting status…')}</span>
   <button type="button" className="font-semibold text-indigo-800" onClick={()=>refresh(v=>v+1)}>Check accounting</button>
  </div>
  {message&&<p role="status" className="rounded-lg bg-teal-50 p-3 text-sm text-teal-900">{message}</p>}
  {children}
 </Context.Provider>;
}
type Action={
 kind:'accrue'|'salary'|'issue'|'repay'|'remit';source:string;label:string;balance:string;onPosted:()=>void;
 remittance?:{fund:string;period:string;accountId:string;receiptReference:string;evidence:string;allocations:{accrualId:string;amount:string;expectedOutstanding:string}[]};
 disabled?:boolean;
};
const names={accrue:'Post payroll',salary:'Record salary payment',issue:'Issue advance',repay:'Record repayment',remit:'Record remittance'};
const field='mt-1 w-full rounded-lg border border-slate-300 bg-white p-2';
export function PayrollAction(props:Action){
 const scope=useContext(Context);
 const [open,setOpen]=useState(false);
 if(!scope)return null;
 return <>
  <button type="button" className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50" disabled={props.disabled} onClick={()=>setOpen(true)}>{names[props.kind]}</button>
  {open&&<PostingEditor {...props} scope={scope} close={()=>setOpen(false)}/>}
 </>;
}
function PostingEditor({kind,label,source,balance,remittance,scope,close,onPosted}:Action&{scope:Scope;close:()=>void}){
 const [accountId,setAccount]=useState(remittance?.accountId||''),[amount,setAmount]=useState(balance),[evidence,setEvidence]=useState(remittance?.evidence||'');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState('');
 const lock=useRef(false);
 const {shopId,authToken,options}=scope;
 const account=options.accounts.find(a=>a.id===accountId);
 const item=encodeURIComponent(source);
 const path={accrue:'proposals/'+item+'/post',salary:'salary-payments',issue:'advances/'+item+'/disburse',repay:'advances/'+item+'/repay',remit:'statutory-settlements'}[kind];
 const ready=kind==='accrue'||(account&&evidence.trim()&&/^\d+(\.\d{1,2})?$/.test(amount)&&Number(amount)>0&&Number(amount)<=Number(balance));
 async function submit(e:React.FormEvent){
  e.preventDefault();
  if(lock.current||!ready)return;
  const body=retry||JSON.stringify({confirm:true,requestId:crypto.randomUUID(),postingDate:options.day,
   ...(kind==='accrue'?{}:remittance||{accountId,amount,expectedOutstanding:balance,evidence:evidence.trim(),...(kind==='salary'?{accrualId:source}:{})})});
  lock.current=true;setBusy(true);setError('');scope.success('');
  try{
   const r=await fetch('/api/ars/payroll/'+path,{method:'POST',headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'},body,signal:AbortSignal.timeout(30000)});
   const d=await r.json();
   if(r.status===409||r.status===400){setError(d.error||'Review the request.');setRetry('');return;}
   if(!r.ok||typeof d.replayed!=='boolean'||d.id!==(kind==='accrue'?source:JSON.parse(body).requestId))throw Error();
   scope.success((d.replayed?'Already recorded':'Recorded')+' · '+label+' · Rs. '+amount);
   close();onPosted();
  }catch{setRetry(body);setError('Could not confirm the result. Retry the same request or check the register before entering it again.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <AccountingEditorModal title={names[kind]} subtitle={label} busy={busy} closeLabel="Close" onClose={close}>
  <form className="min-h-0 overflow-y-auto space-y-4 p-4 text-left text-sm font-normal" onSubmit={submit}>
   <p className="rounded-lg bg-slate-50 p-3">{kind==='accrue'?'Approved net salary':kind==='remit'?'Receipt total':kind==='issue'?'Approved amount':'Outstanding'} · <strong>Rs. {balance}</strong></p>
   <fieldset disabled={busy||!!retry} className="space-y-3">
    {kind!=='accrue'&&<p>Posting date · {options.day}</p>}
    {remittance?<p>{account?.name||'Bank mapping required'} · {remittance.receiptReference} · {remittance.allocations.length} allocations</p>:kind!=='accrue'&&<>
     <label className="block">{kind==='repay'?'Received into':'Paid from'}<select required className={field} value={accountId} onChange={e=>setAccount(e.target.value)}><option value="">Select account</option>{options.accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.kind}</option>)}</select></label>
     {!options.accounts.length&&<p>No mapped bank or office cash accounts available.</p>}
     {kind!=='issue'&&<label className="block">Amount (LKR)<input className={field} type="number" required min="0.01" step="0.01" max={balance} value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
     <label className="block">Receipt or supporting evidence<textarea className={field} required maxLength={500} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
    </>}
    <p>{kind==='accrue'?'This records the approved liability. Salary payment is a separate step.':'Record only a completed transaction. This updates the ledger without sending money.'}</p>
   </fieldset>
   {error&&<p role="alert" className="text-red-800">{error}</p>}
   <button disabled={busy||!ready} className="w-full rounded-lg bg-amber-400 p-3 font-semibold text-slate-950 disabled:opacity-50">{busy?'Recording…':retry?'Retry same request':'Confirm · '+names[kind]}</button>
  </form>
 </AccountingEditorModal>;
}
