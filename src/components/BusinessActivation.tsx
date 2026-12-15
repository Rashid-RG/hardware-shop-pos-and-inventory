import React,{useRef,useState} from 'react';
import {Download,FileKey2,ShieldCheck} from 'lucide-react';
import {ProductBrand} from './BusinessBrand';

export type Activation={state:string;expiresAt?:number;request?:{businessId:string;issuerFingerprint:string}};
const guidance:Record<string,string>={
 missing:'Choose the TEST license file supplied by RS Nextward for this business.',
 invalid:'This file could not be verified. Choose the original license file from RS Nextward.',
 expired:'This TEST license has expired. Ask RS Nextward for a renewed file.',
 future:'This license is not yet valid. Check the computer date or contact RS Nextward.',
 mismatch:'This license belongs to another business. Choose the correct file.',
 unavailable:'The installation could not verify licenses. Contact RS Nextward to check the setup.',
};
export function LicenseConfirmation({expiresAt}:{expiresAt?:number}){
 return <p role="status" className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">
  <ShieldCheck className="size-4 shrink-0" aria-hidden="true"/>TEST license verified{expiresAt?' · Expires '+new Date(expiresAt).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}):''}
 </p>;
}
export function BusinessActivation({initial,onVerified,onLogin}:{initial:Activation;onVerified:(result:Activation)=>void;onLogin:()=>void}){
 const [message,setMessage]=useState(guidance[initial.state]||guidance.invalid);
 const [busy,setBusy]=useState(false);
 const lock=useRef(false);
 const request=initial.request;
 const canRequest=request&&/^rsn_biz_[0-9a-f]{32}$/.test(request.businessId)&&/^[0-9a-f]{64}$/.test(request.issuerFingerprint);
 function downloadRequest(){
   if(!request||!canRequest)return;
   const data={schema:1,product:'RS Nextward ERP',channel:'TEST',businessId:request.businessId,issuerFingerprint:request.issuerFingerprint};
   const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
   const link=document.createElement('a');
   link.href=url;link.download='RSN-Request-'+request.businessId.slice(-8)+'.json';
   document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
   setMessage('Send the request file to RS Nextward. Choose the signed license when you receive it.');
 }
 async function check(file:File){
  if(lock.current)return;
  lock.current=true;setBusy(true);
  try{
   if(!file.size||file.size>8192){setMessage('Choose a license file up to 8 KB.');return;}
   let record;
   try{record=JSON.parse(await file.text());}catch{setMessage(guidance.invalid);return;}
   if(!record||typeof record!=='object'||Object.keys(record).sort().join(',')!=='grant,signature'){setMessage(guidance.invalid);return;}
   const response=await fetch('/api/auth/setup-license',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(record),signal:AbortSignal.timeout(15000)});
   if(response.status===409){onLogin();return;}
   if(response.status===429){setMessage('Too many attempts. Wait before trying again.');return;}
   const result=await response.json();
   if(response.ok&&result.state==='verified'){onVerified(result);return;}
   setMessage(guidance[result.state]||'Could not verify your license. Please try again.');
  }catch{setMessage('Cannot reach the local service. Check the connection and try again.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <main className="grid min-h-[100dvh] place-items-center bg-[#101d32] p-4 text-slate-950">
  <section className="w-full min-w-0 max-w-lg rounded-3xl bg-white p-5 shadow-xl sm:p-8" aria-labelledby="activate-title">
   <ProductBrand dark/>
   <div className="my-5 border-t border-slate-200 pt-5">
    <h1 id="activate-title" className="font-heading text-2xl font-bold">Activate your TEST license</h1>
    <p className="mt-2 text-sm text-slate-600">The license is checked on this computer. No Google sign-in is needed.</p>
   </div>
   <p id="license-message" role="status" className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{busy?'Checking license…':message}</p>
   {initial.state!=='unavailable'&&<label className="relative flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-400 px-3 text-sm font-bold focus-within:ring-2 focus-within:ring-blue-700 focus-within:ring-offset-2">
    <FileKey2 aria-hidden="true" className="size-5"/>Choose license file
    <input className="absolute inset-0 w-full cursor-pointer opacity-0" type="file" accept=".json,application/json" disabled={busy}
     aria-describedby="license-message" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void check(f);}}/>
   </label>}
   {canRequest&&<div className="mt-5 border-t border-slate-200 pt-4">
     <h2 className="font-semibold">Need a license?</h2>
     <p className="mt-1 text-sm text-slate-600">Send RS Nextward a request for this installation. It contains identifiers only, not your password or business records.</p>
     <button type="button" disabled={busy} onClick={downloadRequest} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded text-sm font-bold text-blue-800 underline"><Download className="size-4" aria-hidden="true"/>Download license request</button>
   </div>}
   <button type="button" disabled={busy} onClick={onLogin} className="mt-3 min-h-11 w-full rounded-xl border border-slate-300 text-sm font-semibold">Back to login</button>
  </section>
 </main>;
}
