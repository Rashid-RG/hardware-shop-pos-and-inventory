import React,{useEffect,useRef,useState} from 'react';

type Step='request'|'confirm'|'review'|'check'|'enable'|'status';
const labels:Record<Step,string>={
 request:'Send owner verification code',confirm:'Verify email',review:'Request independent approval',
 check:'Check approval',enable:'Enable automatic invoice PDFs',status:'Check current enrollment'
};
type Props={email:string;setupId:string;authToken:string;onBusyChange?:(busy:boolean)=>void};

export default function InvoiceSetupPanel({email,setupId,authToken,onBusyChange}:Props){
 const [step,setStep]=useState<Step>('request'),[challenge,setChallenge]=useState(''),[code,setCode]=useState('');
 const [password,setPassword]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false);
 const [uncertain,setUncertain]=useState(false);
 const [message,setMessage]=useState(''),[enrolled,setEnrolled]=useState(false);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>{
  setPassword('');setChallenge('');setConsent(false);setStep('request');setCode('');setMessage('');setEnrolled(false);setUncertain(false);setBusy(false);
  return ()=>{active.current?.abort();active.current=null;};
 },[authToken,setupId,email]);
 useEffect(()=>{onBusyChange?.(busy);return ()=>onBusyChange?.(false);},[busy,onBusyChange]);
 async function run(action:Step){
  if(active.current||!password||(uncertain&&action!=='status')||(action!=='status'&&!consent))return;
  const controller=new AbortController();
  active.current=controller;setBusy(true);setMessage('');
  try{
   const response=await fetch('/api/admin/business-email/invoice-setup',{
    method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},
    body:JSON.stringify({setupId,action,currentPassword:password,consent,
     ...(action==='confirm'?{challengeId:challenge,code}:{}),
     ...(action==='enable'?{confirmation:'ENROLL INVOICES '+setupId}:{})}),
    cache:'no-store',signal:controller.signal
   });
   const data=await response.json();
   if(controller.signal.aborted)return;
   if(!response.ok)throw Error(data.error||'Check invoice setup before retrying.');
   if(action==='status')setUncertain(false);
   setEnrolled(data.state==='active');
   switch(data.state){
    case 'code':setChallenge(data.challengeId);setStep('confirm');setMessage('Enter the six-digit code from your business inbox.');break;
    case 'verified':setChallenge('');setStep('review');setMessage('Owner email verified. Request approval for this computer.');break;
    case 'pending':setStep('check');setMessage('Waiting for independent approval. Check again after review.');break;
    case 'approved':setStep('enable');setMessage('Device approved. Review the setup ID before enabling delivery.');break;
    case 'active':setMessage('Enrollment confirmed. Each customer must consent and verify their mailbox before receiving invoices.');break;
    default:setMessage('Enrollment unconfirmed. Check the code or approval status. Existing records have been preserved.');
   }
  }catch(error){
   if(controller.signal.aborted)return;
   if(action==='enable'){
    setUncertain(true);
    setMessage('Enrollment could not be confirmed. Check current enrollment before retrying.');
   }else setMessage(error instanceof Error?error.message:'Setup unavailable.');
  }
  finally{
   if(active.current===controller){active.current=null;setPassword('');setConsent(false);setCode('');setBusy(false);}
  }
 }
 const button='rounded-lg bg-amber-300 px-3 py-2 font-semibold text-slate-900 disabled:opacity-50';
 return <section className="space-y-3 rounded-xl border border-slate-600 bg-slate-900 p-4 text-sm text-slate-100">
  <h4 className="font-semibold">Automatic customer invoices</h4>
  <p className="break-all">Business email <strong>{email}</strong></p>
  <p className="break-all">Setup ID <code>{setupId}</code></p>
  <p>Only new completed sales qualify. Customers must agree to invoice emails and verify their address. Older invoices stay on hold.</p>
  <label className="block">Current administrator password<input type="password" autoComplete="current-password" maxLength={128} disabled={busy} value={password} onChange={e=>setPassword(e.target.value)} className="mt-1 block w-full rounded bg-slate-800 p-2"/></label>
  {!enrolled&&!uncertain&&<>
   {step==='confirm'&&<label className="block">Email code<input inputMode="numeric" autoComplete="one-time-code" value={code} disabled={busy} maxLength={6} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} className="block w-full rounded bg-slate-800 p-2"/></label>}
   <label className="block"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> {step==='enable'?'I approve automatic invoice delivery for this setup ID.':'I authorize this step for the business email shown above.'}</label>
   <button type="button" className={button} disabled={busy||!password||!consent||(step==='confirm'&&code.length!==6)} onClick={()=>void run(step)}>{labels[step]}</button>
   {step!=='request'&&<button type="button" className="ml-3 underline" disabled={busy} onClick={()=>{setStep('request');setChallenge('');setPassword('');setCode('');setConsent(false);setMessage('');}}>Start verification again</button>}
  </>}
  <button type="button" disabled={busy||!password} className="block underline disabled:opacity-50" onClick={()=>void run('status')}>{labels.status}</button>
  {message&&<p role="status">{message}</p>}
 </section>;
}
