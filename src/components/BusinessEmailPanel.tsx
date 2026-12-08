import React,{useEffect,useRef,useState} from 'react';
type Status={email:string;verified:boolean;enabled:boolean;transportConfigured:boolean;deliveryProtected?:boolean;counts?:Record<string,number>};
export default function BusinessEmailPanel({authToken,initiallyOpen=false,onConfigureTransport}:{authToken:string;initiallyOpen?:boolean;onConfigureTransport?:()=>void}){
 const [open,setOpen]=useState(initiallyOpen),[status,setStatus]=useState<Status|null>(null),[password,setPassword]=useState(''),[code,setCode]=useState(''),[challenge,setChallenge]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const running=useRef(false),active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();},[authToken]);
 useEffect(()=>{
  if(!initiallyOpen)return;
  const controller=new AbortController();
  let cancelled=false;
  setBusy(true);
  fetch('/api/admin/business-email',{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:controller.signal})
   .then(async response=>{const result=await response.json();if(!response.ok)throw Error(result.error||'Email status unavailable.');if(!cancelled)setStatus(result);})
   .catch(error=>{if(!cancelled)setMessage(error instanceof Error?error.message:'Email status unavailable.');})
   .finally(()=>{if(!cancelled)setBusy(false);});
  return ()=>{cancelled=true;controller.abort();};
 },[authToken,initiallyOpen]);
 async function request(path:string,body?:object){
  const controller=new AbortController();active.current=controller;
  const response=await fetch('/api/admin/business-email'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+authToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:controller.signal});
  const result=await response.json();
  if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Email operation failed.');
  return result;
 }
 async function operate(action:'status'|'request'|'verify'){
  if(running.current)return;
  running.current=true;setBusy(true);setMessage('');
  try{
   if(action==='status')setStatus(await request(''));
   if(action==='request'){
    const result=await request('/request',{currentPassword:password,reactivate:status?.verified===true&&!status.deliveryProtected});
    setChallenge(result.challengeId);setCode('');setMessage('Verification code requested. Check your inbox.');
   }
   if(action==='verify'){
    const result=await request('/verify',{challengeId:challenge,code,reactivate:status?.verified===true&&!status.deliveryProtected,confirmation:'RESUME NEW NOTIFICATIONS ONLY'});
    setChallenge('');setCode('');
    setStatus(await request(''));
    setMessage(result.reactivated?(result.deliveryProtected?'Notifications resumed for new events. Older pending messages are held for review.':'Delivery remains paused; refresh and review protection.'):result.welcomeAccepted?'Email verified. Welcome email accepted by the provider.':'Email verified. Welcome email delivery was not confirmed.');
   }
  }catch(error){if(!(error instanceof Error&&error.name==='AbortError'))setMessage(error instanceof Error?error.message:'Email operation unavailable.');}
  finally{setPassword('');setBusy(false);running.current=false;active.current=null;}
 }
 return <section className="border-t border-slate-700 pt-3 text-xs text-slate-200">
  <button type="button" className="text-sm font-semibold text-amber-300" disabled={busy} onClick={()=>{if(open){setOpen(false);setPassword('');setCode('');setChallenge('');setStatus(null);setMessage('');}else{setOpen(true);void operate('status');}}}>{open?'Close business email':'Business email & notifications'}</button>
  {open&&<div className="mt-2 space-y-3 rounded-xl bg-slate-800 p-3">
   {status?<><p className="break-all">Registered email: <strong>{status.email}</strong></p>{status.verified&&!status.deliveryProtected&&<p role="status" className="text-amber-300">Automatic delivery is paused. Confirm your password and email code to resume new notifications only. Older pending notifications will be held for review, not resent.</p>}
   {status.verified&&status.deliveryProtected?<><p className="text-emerald-300">Email verified {status.enabled?'· automatic invoice queue enabled':''}</p>
    <div className="grid grid-cols-2 gap-2">{[['queued','Pending'],['accepted','Accepted by provider'],['uncertain','Needs review'],['blocked','Blocked']].map(([key,label])=><div key={key} className="rounded bg-slate-900 p-2">{label}<strong className="block text-lg">{status.counts?.[key]||0}</strong></div>)}</div><p>Provider acceptance is not confirmation of inbox delivery.</p></>:!status.transportConfigured?<div className="space-y-2"><p className="text-amber-300">Configure the protected email connection before sending a verification code. Offline billing remains available.</p>{onConfigureTransport?<button type="button" onClick={onConfigureTransport} className="rounded border border-slate-500 px-3 py-2 font-semibold">Configure email connection</button>:<p>Configure email password recovery below, then refresh this panel.</p>}</div>:challenge?<><label className="block">Verification code<input autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} disabled={busy} className="mt-1 block w-full rounded border border-slate-600 bg-slate-900 p-2"/></label><button type="button" disabled={busy||code.length!==6} onClick={()=>void operate('verify')} className="rounded bg-amber-400 px-3 py-2 font-bold text-slate-900 disabled:opacity-50">{status.verified?'Resume new notifications only':'Verify email'}</button><button type="button" disabled={busy} onClick={()=>{setChallenge('');setCode('');}} className="ml-2 underline">Request another code</button></>:<><p>{status.verified?'Reverify the original business email to protect notification delivery on this computer.':'Verify your email once to enable automatic invoice notifications.'} Offline billing will continue.</p><label className="block">Current administrator password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} disabled={busy} className="mt-1 block w-full rounded border border-slate-600 bg-slate-900 p-2"/></label><button type="button" disabled={busy||!password} onClick={()=>void operate('request')} className="rounded bg-amber-400 px-3 py-2 font-bold text-slate-900 disabled:opacity-50">Send verification code</button></>}
   </>:<p>{busy?'Checking email settings…':'Email status unavailable.'}</p>}
   {message&&<p role="status">{message}</p>}<button type="button" disabled={busy} onClick={()=>void operate('status')} className="block underline">Refresh status</button>
  </div>}
 </section>;
}
