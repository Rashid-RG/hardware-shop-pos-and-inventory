import React,{useEffect,useRef,useState} from 'react';

const generate=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
export function GoogleDriveSetupWizard({authToken,onClose,onConnected,reconnect=false}:{authToken:string;onClose:()=>void;onConnected:()=>void;reconnect?:boolean}){
 const [ready,setReady]=useState<{available:boolean;message:string}|null>(null);
 const [keys,setKeys]=useState<{password:string;salt:string}|null>(null);
 const [saved,setSaved]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const locked=useRef(false);
 useEffect(()=>{
  const c=new AbortController();
  fetch(reconnect?'/api/backup/cloud-reconnect':'/api/backup/cloud-setup',{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:c.signal}).then(async r=>{
   const data=await r.json();if(!r.ok)throw Error('Setup unavailable.');
   if(!c.signal.aborted)setReady(data);
  }).catch(()=>{if(!c.signal.aborted)setReady({available:false,message:'Could not check backup setup.'});});
  return()=>c.abort();
 },[authToken,reconnect]);
 const connect=async()=>{
  if(locked.current||!ready?.available||(!reconnect&&(!keys||!saved)))return;
  locked.current=true;setBusy(true);setError('');
  try{
   const r=await fetch(reconnect?'/api/backup/cloud-reconnect':'/api/backup/cloud-setup',{method:'POST',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify(reconnect?{confirmation:'RECONNECT SAME ACCOUNT'}:{...keys,confirmation:'SAVED RECOVERY KEYS'})});
   const data=await r.json();if(!r.ok||!data.success)throw Error(data.error||'Connection unavailable.');
   setKeys(null);onConnected();
  }catch(e){setError(e instanceof Error?e.message:'Connection result unavailable. Check the existing connection before retrying.');}
  finally{locked.current=false;setBusy(false);}
 };
 return <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4">
  <section role="dialog" aria-modal="true" aria-label="Connect Google Drive" className="w-full max-w-lg max-h-[90dvh] overflow-auto rounded-xl bg-white p-5 space-y-4">
   <div><h3 className="text-lg font-bold">{reconnect?'Reconnect Google Drive':'Connect Google Drive'}</h3><p className="text-sm text-slate-600">{reconnect?'Same account · original encryption retained':'Encrypted backups · new connection only'}</p></div>
   <p role="status" className="text-sm">{ready?.message||'Checking the installed backup utility…'}</p>
   {ready?.available&&reconnect&&<><p className="text-sm">Choose the original Google account in your browser. ARS checks the original account identity, unchanged encryption settings and the last verified backup before accepting the new authorization.</p><button type="button" disabled={busy} onClick={()=>void connect()} className="rounded bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{busy?'Verifying authorization and original backup…':'Authorize original Google account'}</button></>}
   {ready?.available&&!reconnect&&<><p className="text-sm">1. Generate and save your recovery keys. Keep both in a password manager or secure offline location. Losing them may make your encrypted backups unrecoverable.</p>
    {!keys?<button type="button" onClick={()=>setKeys({password:generate(),salt:generate()})} className="rounded border px-3 py-2 text-sm font-semibold">Generate recovery keys</button>:<>
     <div className="rounded border p-3 space-y-2 text-sm"><label className="block">Encryption password<input readOnly spellCheck={false} autoComplete="off" className="block w-full rounded border p-2 font-mono text-xs" value={keys.password}/></label><label className="block">Encryption salt<input readOnly spellCheck={false} autoComplete="off" className="block w-full rounded border p-2 font-mono text-xs" value={keys.salt}/></label></div>
     <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={saved} disabled={busy} onChange={e=>setSaved(e.target.checked)}/><span>I saved both recovery keys securely and understand that they are required for recovery.</span></label>
     <p className="text-sm">2. Continue to Google. Your default browser will ask you to sign in and grant Drive access to rclone. Full Drive access is requested to check for existing backup folders. Google credentials are entered only on Google's own page.</p>
     <button type="button" disabled={!saved||busy} onClick={()=>void connect()} className="rounded bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{busy?'Waiting for Google authorization…':'Connect Google account'}</button>
     {busy&&<p role="status" className="text-xs">Complete the browser authorization on this computer. Setup has a limited authorization window. Do not close the application during this operation.</p>}
     <p className="text-xs text-slate-600">3. After connecting, run an encrypted backup and confirm verification before enabling the daily schedule.</p>
    </>}</>}
   {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
   <button type="button" disabled={busy} onClick={onClose} className="rounded border px-3 py-2 text-sm disabled:opacity-40">Close setup</button>
  </section>
 </div>;
}
