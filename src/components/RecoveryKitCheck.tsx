import React,{useLayoutEffect,useRef,useState} from 'react';

type Props={authToken:string;deviceId?:string;disabled:boolean};
export function RecoveryKitCheck({authToken,deviceId,disabled}:Props){
 const mode=deviceId?'code':'keys';
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
 const [result,setResult]=useState<'passed'|'failed'|null>(null);
 const active=useRef<AbortController|null>(null);
 const secret=useRef<HTMLInputElement>(null),salt=useRef<HTMLInputElement>(null),admin=useRef<HTMLInputElement>(null);
 function clear(){
  for(const ref of [secret,salt,admin])if(ref.current)ref.current.value='';
 }
 useLayoutEffect(()=>{
  setResult(null);setOpen(false);setBusy(false);
  return ()=>{active.current?.abort();active.current=null;clear();};
 },[authToken,deviceId]);
 async function check(){
  if(disabled||active.current||!admin.current?.value||!secret.current?.value)return;
  const value=secret.current.value.trim(),second=salt.current?.value.trim();
  if(mode==='code'?!/^[A-Za-z0-9_-]{43}$/.test(value):
     !/^[a-f0-9]{64}$/.test(value)||!second||!/^[a-f0-9]{64}$/.test(second)||second===value){
   clear();setResult('failed');return;
  }
  const body=JSON.stringify({mode,currentPassword:admin.current.value,confirmation:'CHECK SAVED RECOVERY KIT',
   ...(deviceId?{deviceId,recoveryCode:value}:{password:value,salt:second})});
  clear();setResult(null);setBusy(true);
  const task=new AbortController();active.current=task;
  try{
   const r=await fetch('/api/backup/cloud-recovery-check',{method:'POST',body,signal:task.signal,cache:'no-store',
    headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'}});
   const data=await r.json();
   if(active.current!==task)return;
   if(!r.ok||data?.checked!==true||data.mode!==mode||data.operationalRecoveryAuthorized!==false)throw Error();
   setResult('passed');setOpen(false);
  }catch{if(active.current===task)setResult('failed');}
  finally{if(active.current===task){active.current=null;setBusy(false);}}
 }
 const field='block mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2';
 return <div className="mt-2 text-sm text-slate-800">
  <button type="button" aria-expanded={open} className="font-semibold text-blue-900 underline disabled:opacity-50"
   disabled={busy||disabled} onClick={()=>{clear();setOpen(!open);setResult(null);}}>
   {open?'Cancel check':deviceId?'Check saved recovery code':'Check both saved recovery keys'}
  </button>
  {open&&<fieldset disabled={disabled||busy} className="my-2 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
   <p>Use your offline copy on the original PC. ARS compares it with the keys for this Drive backup. It may download backup data for verification. This check keeps your existing keys and data.</p>
   <label className="block">{deviceId?'Saved private recovery code':'Original encryption password'}
    <input ref={secret} type="password" autoComplete="off" spellCheck={false} className={field} onChange={()=>setResult(null)}/>
   </label>
   {!deviceId&&<label className="block">Original encryption salt<input ref={salt} type="password" autoComplete="off" spellCheck={false} className={field} onChange={()=>setResult(null)}/></label>}
   <label className="block">Administrator password for this check<input ref={admin} type="password" autoComplete="off" className={field} onChange={()=>setResult(null)}/></label>
   <button type="button" onClick={()=>void check()} className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50">Verify saved credentials</button>
  </fieldset>}
  {busy&&<p role="status">Checking the original Drive backup. Keep ARS open.</p>}
  {result==='passed'&&<p role="status" className="mt-2 font-semibold text-emerald-800">{deviceId?'Saved code matches':'Both saved keys match'} this Drive backup. A full recovery test is still required.</p>}
  {result==='failed'&&<p role="alert" className="mt-2 text-amber-900">Check incomplete. Keep the original PC and keys. Check your saved credentials, owner verification and Drive connection before trying again.</p>}
 </div>;
}
