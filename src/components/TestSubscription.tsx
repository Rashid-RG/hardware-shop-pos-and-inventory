import React,{useEffect,useState} from 'react';
import {CalendarDays} from 'lucide-react';

type Status={state:string;businessId?:string;expiresAt?:number;serial?:string};
const url='/api/admin/test-subscription';
const format=(ms:number)=>new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Colombo'}).format(ms);
const errors:Record<string,string>={
 mismatch:'This file belongs to another business.',
 expired:'The selected renewal has expired.',
 future:'This renewal is not valid yet. Check the computer clock.',
 'not-longer':'Choose a new license with a later expiry date.',
 changed:'The installed license changed. Refresh and review again.',
 invalid:'Choose a signed RS Nextward TEST license JSON file.'
};

export function subscriptionLabel(status:Status,now=Date.now()){
 if(!status.expiresAt)return 'Cannot verify license';
 const remaining=status.expiresAt-now;
 if(status.state==='expired'||remaining<=0)return 'Expired';
 if(remaining<=86400000)return 'Expires within 24 hours';
 if(remaining<=30*86400000)return 'Expires in '+Math.ceil(remaining/86400000)+' days';
 return 'Active';
}

export default function TestSubscription({authToken}:{authToken:string;key?:string}){
 const [current,setCurrent]=useState<Status|null>(null);
 const [preview,setPreview]=useState<{record:unknown;details:Status}|null>(null);
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [reload,setReload]=useState(0);
 const [now,setNow]=useState(Date.now);
 useEffect(()=>{
  if(!authToken||!['127.0.0.1','localhost','[::1]'].includes(location.hostname))return;
  const controller=new AbortController();
  setCurrent(null);setPreview(null);
  fetch(url,{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:controller.signal})
   .then(async r=>{
    if(r.status===403||r.status===404)return;
    if(!r.ok)throw Error();
    const data=await r.json();
    if(!controller.signal.aborted&&data.state!=='not-enrolled')setCurrent(data);
   }).catch(()=>{if(!controller.signal.aborted)setCurrent({state:'unavailable'});});
  const timer=window.setInterval(()=>setNow(Date.now()),60000);
  return ()=>{controller.abort();window.clearInterval(timer);};
 },[authToken,reload]);
 if(!current)return null;
 const label=subscriptionLabel(current,now);
 async function send(action:'preview'|'apply',record:unknown){
  const response=await fetch(url+'/'+action,{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},
   body:JSON.stringify({record,expectedSerial:current?.serial})});
  const data:Status=await response.json();
  if(!response.ok||data.state!==(action==='apply'?'verified':'preview'))throw Error(errors[data.state]||'');
  return data;
 }
 async function choose(file:File){
  setBusy(true);setPreview(null);setMessage('');
  try{
   if(!file.size||file.size>8192)throw Error(errors.invalid);
   const record=JSON.parse(await file.text());
   const details=await send('preview',record);
   setPreview({record,details});
  }catch(e){setMessage(e instanceof SyntaxError?errors.invalid:e instanceof Error&&Object.values(errors).includes(e.message)?e.message:'Could not verify this file. Check the local service and try again.');}
  finally{setBusy(false);}
 }
 async function apply(){
  if(!preview||busy)return;
  setBusy(true);
  try{
   const saved=await send('apply',preview.record);
   if(saved.serial!==preview.details.serial||saved.expiresAt!==preview.details.expiresAt)throw Error();
   setCurrent(saved);setNow(Date.now());setMessage('Renewal saved and verified.');
  }catch{setMessage('Renewal not confirmed. Refresh the installed status before trying again.');}
  finally{setPreview(null);setBusy(false);}
 }
 const secondary='rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50';
 return <section aria-label="TEST subscription" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-900">
  <div className="flex flex-wrap items-center gap-3">
   <CalendarDays aria-hidden="true" size={20}/>
   <h2 className="font-bold text-base">Subscription · TEST</h2>
   <span role="status" className={label==='Active'?'text-emerald-800 font-semibold':'text-amber-900 bg-amber-50 px-2 py-1 rounded font-semibold'}>{label}</span>
   <button type="button" className={'ml-auto '+secondary} disabled={busy} onClick={()=>{setMessage('');setReload(n=>n+1);}}>Refresh status</button>
  </div>
  {current.serial&&current.expiresAt?<div className="mt-3 space-y-3">
   <p>License expiry: <strong>{format(current.expiresAt)} Sri Lanka time</strong></p>
   <details><summary className="cursor-pointer font-semibold">Business and license IDs</summary>
    <p className="break-all">Business: {current.businessId}</p><p className="break-all">License: {current.serial}</p>
   </details>
   {preview?<div className="rounded-lg bg-slate-50 p-4 space-y-3">
    <h3 className="font-bold">Review renewal</h3>
    <p className="break-all">Business: {preview.details.businessId}</p>
    <p>New expiry: <strong>{format(preview.details.expiresAt!)} Sri Lanka time</strong></p>
    <p>This replaces the installed TEST license. No payment will be taken.</p>
    <div className="flex flex-wrap gap-2">
     <button type="button" className={secondary} disabled={busy} onClick={()=>setPreview(null)}>Cancel</button>
     <button type="button" className="rounded-lg bg-amber-400 px-4 py-2 font-bold text-slate-950" disabled={busy} onClick={apply}>Apply renewal</button>
    </div>
   </div>:<label className="block font-semibold">Choose renewal file (.json)
    <input type="file" accept=".json,application/json" disabled={busy} className="mt-2 block max-w-full file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:text-white"
     onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void choose(file);}}/>
   </label>}
  </div>:<p className="mt-2">Refresh or contact RS Nextward to check the installed license.</p>}
  <p className="mt-2 text-slate-600">TEST expiry does not interrupt billing or access to your records.</p>
  <p role="status" className="font-semibold">{busy?'Checking license…':message}</p>
 </section>;
}
