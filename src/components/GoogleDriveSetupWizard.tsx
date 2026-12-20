import React,{useEffect,useRef,useState} from 'react';

const generate=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
export function GoogleDriveSetupWizard({authToken,onClose,onConnected,reconnect=false,recover=false}:{authToken:string;onClose:()=>void;onConnected:()=>void;reconnect?:boolean;recover?:boolean}){
 const [ready,setReady]=useState<{available:boolean;message:string;verifiedOwnerEmail?:string|null}|null>(null);
 const [keys,setKeys]=useState<{password:string;salt:string}|null>(recover?{password:'',salt:''}:null);
 const [saved,setSaved]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [kitCopied,setKitCopied]=useState('');
 const locked=useRef(false),pending=useRef<AbortController|null>(null);
 const [showKeys,setShowKeys]=useState(false);
 const close=()=>{
  pending.current?.abort();
  onClose();
 };
 useEffect(()=>{
  const escape=(event:KeyboardEvent)=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
  };
  window.addEventListener('keydown',escape,true);
  return()=>window.removeEventListener('keydown',escape,true);
 },[onClose]);
 useEffect(()=>{
  const c=new AbortController();
  fetch(reconnect?'/api/backup/cloud-reconnect':'/api/backup/cloud-setup',{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:c.signal}).then(async r=>{
   const data=await r.json();if(!r.ok)throw Error('Setup unavailable.');
   if(!c.signal.aborted)setReady(data);
  }).catch(()=>{if(!c.signal.aborted)setReady({available:false,message:'Could not check backup setup.'});});
  return()=>{c.abort();pending.current?.abort();};
 },[authToken,reconnect]);
 const connect=async()=>{
  if(locked.current||!ready?.available||(!recover&&!reconnect&&!ready.verifiedOwnerEmail)||(!reconnect&&(!keys||!saved||! /^[a-f0-9]{64}$/.test(keys.password)||! /^[a-f0-9]{64}$/.test(keys.salt)||keys.password===keys.salt)))return;
  const request=new AbortController();pending.current=request;
  locked.current=true;setBusy(true);setShowKeys(false);setError('');
  try{
   const r=await fetch(reconnect?'/api/backup/cloud-reconnect':'/api/backup/cloud-setup',{method:'POST',signal:request.signal,headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify(reconnect?{confirmation:'RECONNECT SAME ACCOUNT'}:{...keys,confirmation:recover?'RECOVER ORIGINAL BACKUPS':'SAVED RECOVERY KEYS'})});
   const data=await r.json();if(!r.ok||!data.success)throw Error(data.error||'Connection unavailable.');
   if(!request.signal.aborted){setKeys(null);onConnected();}
  }catch{if(!request.signal.aborted)setError('Drive connection not confirmed. Check connection status before retrying. If Google showed a sign-in limit, try later.');}
  finally{pending.current=null;locked.current=false;if(!request.signal.aborted)setBusy(false);}
 };
 return <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4">
  <section role="dialog" aria-modal="true" aria-label="Connect Google Drive" className="w-full max-w-lg max-h-[90dvh] overflow-auto rounded-xl bg-white p-5 space-y-4">
   <div className="sticky -top-5 z-10 bg-white py-2 border-b">
    <button type="button" onClick={close} className="rounded border px-3 py-2 text-sm font-bold">{busy?'Cancel and close':'Close setup'}</button>
    {busy&&<p role="status" className="mt-2 text-sm">If Google blocks sign-in, close the Google tab and cancel here. If you see a sign-in limit, try later. You can keep using the ERP.</p>}
   </div>
   <div><h3 className="text-lg font-bold">{recover?'Recover existing cloud backups':reconnect?'Reconnect Google Drive':'Connect Google Drive'}</h3><p className="text-sm text-slate-600">{recover?'Recovery mode · uploads blocked':reconnect?'Same account · original encryption retained':'Encrypted backups · new connection only'}</p></div>
   <p role="status" className="text-sm">{ready?.message||'Checking the installed backup utility…'}</p>
   {ready?.available&&reconnect&&<><p className="text-sm">Choose the original Google account in your browser. Allow only files used with this app. ARS checks the original account identity, unchanged encryption settings and the last verified backup before accepting the new authorization.</p><button type="button" disabled={busy} onClick={()=>void connect()} className="rounded bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{busy?'Verifying authorization and original backup…':'Authorize original Google account'}</button></>}
   {ready?.available&&recover&&keys&&<><p className="text-sm">Enter the original 64-character encryption password and salt saved during managed ARS setup. Sign in to the original Google account. Use the original Google Desktop client. Google permits changes to files used with this app. ERP recovery mode only lists and downloads backups and blocks uploads.</p><details className="rounded-lg border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Moving to a new PC? Paste both saved keys together</summary>
    <p className="my-2">Paste the complete recovery text copied during setup. Check both keys and confirm below. This cannot transfer email authorization.</p>
    <input type="password" aria-label="Paste original recovery kit" autoComplete="off" disabled={busy} value="" onChange={()=>{}} placeholder="Paste saved recovery text here" className="w-full rounded border p-2"
      onPaste={event=>{
       event.preventDefault();
       const kit=event.clipboardData.getData('text/plain').trim().replace(/\r\n/g,'\n');
       const parsed=/^RS Nextward ERP recovery keys — keep private\nEncryption password: ([a-f0-9]{64})\nEncryption salt: ([a-f0-9]{64})$/.exec(kit);
       setSaved(false);setShowKeys(false);
       if(!parsed||parsed[1]===parsed[2]){setKeys({password:'',salt:''});setError('Check the original recovery text or enter both keys separately.');return;}
       setKeys({password:parsed[1],salt:parsed[2]});setError('');
      }}/>
   </details><label className="block text-sm">Original encryption password<input type="password" autoComplete="off" disabled={busy} className="block w-full rounded border p-2" value={keys.password} onChange={e=>{setKeys({...keys,password:e.target.value.trim()});setSaved(false);}}/></label><label className="block text-sm">Original encryption salt<input type="password" autoComplete="off" disabled={busy} className="block w-full rounded border p-2" value={keys.salt} onChange={e=>{setKeys({...keys,salt:e.target.value.trim()});setSaved(false);}}/></label><label className="flex gap-2 text-sm"><input type="checkbox" checked={saved} disabled={busy} onChange={e=>setSaved(e.target.checked)}/>I confirm these are the original recovery keys and will authorize the original business Google account.</label><button type="button" disabled={busy||!saved||! /^[a-f0-9]{64}$/.test(keys.password)||! /^[a-f0-9]{64}$/.test(keys.salt)||keys.password===keys.salt} onClick={()=>void connect()} className="rounded bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{busy?'Checking original backup access…':'Authorize recovery'}</button><p className="text-xs">A readable backup list is not a verified restore. Download a backup and run an isolated recovery test next. No operational database is replaced.</p></>}
   {ready?.available&&!reconnect&&!recover&&!ready.verifiedOwnerEmail&&<p role="alert" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Close setup and open My account → Business email. Verify your registered business email and enable the verified owner, then return here to connect Google Drive. Existing backup recovery is still available separately.</p>}
   {ready?.available&&!reconnect&&!recover&&ready.verifiedOwnerEmail&&<><p className="rounded bg-slate-50 p-3 text-sm break-all">Sign in to Google with your verified business email: <strong>{ready.verifiedOwnerEmail}</strong></p><p className="text-sm">1. Generate and save your recovery keys. Keep both in a password manager or secure offline location. Losing them may make your encrypted backups unrecoverable.</p>
    {!keys?<button type="button" onClick={()=>setKeys({password:generate(),salt:generate()})} className="rounded border px-3 py-2 text-sm font-semibold">Generate recovery keys</button>:<>
     <div className="rounded border p-3 space-y-2 text-sm"><label className="block">Encryption password<input type={showKeys?'text':'password'} readOnly spellCheck={false} autoComplete="off" className="block w-full rounded border p-2 font-mono text-xs" value={keys.password}/></label><label className="block">Encryption salt<input type={showKeys?'text':'password'} readOnly spellCheck={false} autoComplete="off" className="block w-full rounded border p-2 font-mono text-xs" value={keys.salt}/></label></div>
     <button type="button" disabled={busy} onClick={()=>setShowKeys(v=>!v)} className="rounded border px-3 py-2 text-sm">{showKeys?'Hide keys':'Show keys'}</button>
     <button type="button" disabled={busy} onClick={async()=>{try{await navigator.clipboard.writeText('RS Nextward ERP recovery keys — keep private\nEncryption password: '+keys.password+'\nEncryption salt: '+keys.salt);setKitCopied('Both keys copied. Save in a secure password manager or offline location, then clear the clipboard.');}catch{setKitCopied('Clipboard unavailable. Save both displayed keys manually.');}}} className="rounded border px-3 py-2 text-sm font-semibold">Copy both recovery keys</button>
     {kitCopied&&<p role="status" className="text-xs">{kitCopied}</p>}
     <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={saved} disabled={busy} onChange={e=>setSaved(e.target.checked)}/><span>I saved both recovery keys securely and understand that they are required for recovery.</span></label>
     <p className="text-sm">2. Continue to Google. Your default browser will ask you to sign in and grant the registered ERP app access to Drive. Check the app name before approving. Allow only files used with this app. Cancel if Google requests all Drive files. Check Drive for an existing ARS-Backups folder before setup. Other apps’ backups may be hidden. Keep the same Google Desktop client for recovery. Google credentials are entered only on Google's own page.</p>
     <button type="button" disabled={!saved||busy} onClick={()=>void connect()} className="rounded bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{busy?'Waiting for Google authorization…':'Connect Google account'}</button>
     {busy&&<p role="status" className="text-xs">Complete sign-in on this computer or cancel setup. Keep the application open while the connection finishes.</p>}
     <p className="text-xs text-slate-600">3. After connecting, run an encrypted backup and confirm verification before enabling the daily schedule.</p>
    </>}</>}
   {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
   <button type="button" onClick={close} className="rounded border px-3 py-2 text-sm">{busy?'Cancel and close':'Close setup'}</button>
  </section>
 </div>;
}
