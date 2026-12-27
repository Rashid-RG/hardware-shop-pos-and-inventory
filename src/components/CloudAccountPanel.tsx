import React,{useLayoutEffect,useRef,useState} from 'react';
import {ShieldCheck,ExternalLink,RefreshCw} from 'lucide-react';
import {RegisteredRecovery} from './RegisteredRecovery';
import {RecoveryKitCheck} from './RecoveryKitCheck';
import {verifiedRecoveryReview} from '../utils/replacementRecovery.mjs';
type Device={deviceId:string;expiresAt:number};
type Status={available:boolean;registeredRecoveryTest?:boolean;readOnlyDrive?:boolean;reason?:string;email?:string;devices?:Device[];pending?:{requestId:string;expiresAt:number}[]};
type AccountProps={
 authToken:string;
 onRecoveryConnected?:()=>void;
 onPrepare?:(stem:string,request:()=>Promise<unknown>)=>Promise<void>;
};
export function CloudAccountPanel({authToken,onRecoveryConnected,onPrepare}:AccountProps){
 const [state,setState]=useState<Status|null>(null),[open,setOpen]=useState(false),[password,setPassword]=useState(''),[enrollment,setEnrollment]=useState(''),[approval,setApproval]=useState(''),[pending,setPending]=useState(''),[url,setUrl]=useState(''),[phase,setPhase]=useState(''),[device,setDevice]=useState(''),[target,setTarget]=useState(''),[issued,setIssued]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [recoveryCode,setRecoveryCode]=useState(''),[saved,setSaved]=useState(false),[recoveryMode,setRecoveryMode]=useState<'publish'|'connect'|null>(null);
 const [candidate,setCandidate]=useState<{stem:string;capturedAt:string;deviceId:string}|null>(null),[trusted,setTrusted]=useState(false);
 const [others,setOthers]=useState<(Device&{authorizedAt:number})[]>([]);
 const [revokeId,setRevokeId]=useState(''),[confirmed,setConfirmed]=useState(false);
 const resetRevoke=()=>{setRevokeId('');setConfirmed(false);};
 const running=useRef(false),active=useRef<AbortController|null>(null);
 const clearSelection=()=>{
  setOthers([]);resetRevoke();setCandidate(null);setTrusted(false);setIssued('');setTarget('');
  setPassword('');setEnrollment('');setApproval('');setRecoveryCode('');setSaved(false);setRecoveryMode(null);
 };
 // Clear the previous session before the first click can start a device lookup.
 useLayoutEffect(()=>{
  clearSelection();setOpen(false);setMessage('');setPending('');setUrl('');setPhase('');setState(null);setDevice('');
  return ()=>{active.current?.abort();};
 },[authToken]);
 async function call(action='',body?:object){
  const c=new AbortController();active.current=c;
  const r=await fetch('/api/admin/cloud-account'+(action?'/'+action:''),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+authToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:c.signal});
  const data=await r.json();c.signal.throwIfAborted();if(!r.ok)throw Error(typeof data.error==='string'?data.error:'Account connection unavailable.');return data;
 }
 async function run(action:string,otp?:string,seed?:string){
  if(running.current)return;running.current=true;setBusy(true);setMessage('');setIssued('');setOthers([]);
  try{
   if(action==='load'){
    clearSelection();setState(null);setUrl('');setPending('');setPhase('');
    const data:Status=await call();setState(data);
    setDevice(data.devices?.some(d=>d.deviceId===device)?device:data.devices?.[0]?.deviceId||'');
   }
   else if(action==='register-phone'||action==='recover-registered'){
    if(!state?.registeredRecoveryTest||!password||!otp)throw Error('Check the registered recovery details.');
    setCandidate(null);setTrusted(false);setRecoveryMode(null);
    if(action==='register-phone'){
     const data=await call(action,{deviceId:device,seed,otp,currentPassword:password,managedCopyConsent:true});
     if(data.enrolled!==true||data.operationalRecoveryAuthorized!==false)throw Error('Phone setup unconfirmed.');
     setMessage('Phone recovery registered. Keep your authenticator entry and offline keys.');
    }else{
     const data=await call(action,{requestId:pending,otp,currentPassword:password});
     if(data.connected!==true||data.recoveryOnly!==true||data.operationalRecoveryAuthorized!==false)throw Error('Read-only connection unconfirmed.');
     setPhase('');setPending('');setUrl('');
     setState({...state,pending:state.pending?.filter(p=>p.requestId!==pending),readOnlyDrive:true});
     const found=data.discovery?.state==='candidate-found'?data.discovery.candidate:null;
     const date=found?.capturedAt&&Number.isFinite(Date.parse(found.capturedAt))?new Date(found.capturedAt).toLocaleString():'';
     setMessage(date?'Backup found from '+date+'. Open Recovery test to verify it. Live data is unchanged.':'Drive connected read-only. Review the backup list in Recovery test before continuing.');
     onRecoveryConnected?.();
    }
   }
   else if(action==='start'){
    setCandidate(null);setTrusted(false);
    const data=await call('start',{currentPassword:password,...(enrollment?{enrollmentCode:enrollment.trim()}:{})});setPending(data.requestId);setUrl(data.authorizationUrl);setPhase('waiting');setMessage('Open the secure Google sign-in page, then check the status.');
   }else if(action==='status'){
    const data=await call('status',{requestId:pending});setPhase(data.status);setUrl(data.status==='waiting'?url:'');setMessage(data.status==='pending-approval'?(state?.registeredRecoveryTest?'Google identity verified. Use your registered phone for recovery or a separate approval code to authorize this PC.':'Google identity verified. A separate device approval code is required.'):data.status==='approved'?'Device approved. Confirm your local administrator password to finish.':data.status==='waiting'?'Complete Google sign-in first.':'Sign-in expired or was not confirmed.');
   }else if(action==='approve'){
    const data=await call('approve',{requestId:pending,currentPassword:password,...(phase==='pending-approval'&&approval?{approvalCode:approval.trim()}:{})});setDevice(data.deviceId);setPending('');setUrl('');setPhase('');setState(await call());setMessage('This computer is authorized. Backup recovery is still a separate verified operation.');
   }else if(action==='inspect'){
    const data=await call('inspect',{deviceId:device});
    const manual=data.envelopeExists?'Device authorized. An encrypted recovery record exists.':'Device authorized. No encrypted recovery record has been published.';
    const activity=state?.registeredRecoveryTest&&data.phoneActivity;
    if(activity){
     const attempt=activity.lastAttempt?new Date(activity.lastAttempt*1000).toLocaleString():'none';
     const granted=activity.lastClaim?new Date(activity.lastClaim*1000).toLocaleString():'none';
     setMessage('Phone recovery registered. Last phone recovery attempt — '+attempt+'. Last successful phone check — '+granted+'. '+(data.envelopeExists?'A separate offline-code record exists.':'Keep both original keys offline.'));
    }else setMessage(manual);
   }else if(action==='devices'){
    const data=await call('devices',{deviceId:device,currentPassword:password});
    setOthers(data.devices);
    setMessage(data.more?'Showing the 49 most recently approved other devices.':data.devices.length?'Match the ID and approval time before revoking access.':'No other active devices found.');
   }else if(action==='revoke'){
    const targetDeviceId=revokeId.trim();
    if(!confirmed||!device||!password||targetDeviceId===device)throw Error('Confirm a different device ID.');
    const result=await call('revoke',{deviceId:device,targetDeviceId,currentPassword:password,confirmation:'REVOKE '+targetDeviceId});
    if(result.revoked!==true||result.targetDeviceId!==targetDeviceId)throw Error('Revocation could not be confirmed.');
    setMessage('Recovery access revoked for '+targetDeviceId+'. Existing local files and backups are unchanged.');
   }else if(action==='issue'){
    const data=await call('issue',{deviceId:device,requestId:target.trim(),currentPassword:password});setIssued(data.approvalCode);setTarget('');setMessage('Give the single-use approval code only to the replacement computer you intend to authorize.');
   }else if(action==='prepare-discovered-recovery'){
    if(!candidate||candidate.deviceId!==device||!trusted||!password)throw Error('Confirm the displayed backup and administrator password.');
    const selected=candidate;
    setCandidate(null);setTrusted(false);
    const prepare=()=>call(action,{deviceId:selected.deviceId,currentPassword:password,stem:selected.stem,trustedBackupConfirmed:true,confirmation:'PREPARE TRUSTED RECOVERY COPY'});
    if(onPrepare){
     await onPrepare(selected.stem,prepare);
     setMessage('Open Recovery test to compare the checked backup with this PC. Live data is unchanged.');
     return;
    }
    const data=await prepare();
    if(data.operationalRecoveryAuthorized!==false)throw Error('Unexpected recovery authorization.');
    if(verifiedRecoveryReview(selected.stem,data)){
     setMessage(data.review.handoffEvidenceReady===true?'Isolated verification passed. Review the retained recovery copy in Backup & Recovery before maintenance handoff. No live data was replaced.':'Recovery copy tested, but further evidence is required before maintenance handoff. Review the retained recovery copy below. No live data was replaced.');
    }else{setMessage('Preparation was not confirmed. Check retained recovery copies below before retrying. No operational restoration was authorized.');}
   }else if(action==='publish-recovery'||action==='retry-recovery'||action==='connect-recovery'){
    if(action==='connect-recovery'){setCandidate(null);setTrusted(false);}
    const data=await call(action,{deviceId:device,currentPassword:password,...(action==='retry-recovery'?{}:{recoveryCode:recoveryCode.trim()}),confirmation:action==='connect-recovery'?(state?.readOnlyDrive?'FIND EXISTING BACKUPS':'CONNECT ORIGINAL READ ONLY'):'SAVED OFFLINE RECOVERY CODE'});
    if(action==='connect-recovery'){
     if(data.connected!==true||data.recoveryOnly!==true||data.operationalRecoveryAuthorized!==false)throw Error('Recovery connection unavailable.');
     setState(previous=>previous?{...previous,readOnlyDrive:true}:previous);
     onRecoveryConnected?.();
     const discovery=data.discovery;
     const candidate=discovery?.candidate;
     if(discovery?.state==='candidate-found'&&typeof candidate?.stem==='string'&&/^ars-[a-z0-9_-]{1,140}-v2-with-uploads$/i.test(candidate.stem)&&typeof candidate?.capturedAt==='string'&&Number.isFinite(Date.parse(candidate.capturedAt))&&candidate.includesUploads===true&&candidate.verification==='not-tested'&&discovery.operationalRecoveryAuthorized===false){
      setCandidate({stem:candidate.stem,capturedAt:candidate.capturedAt,deviceId:device});
      setMessage('Original Drive connected read-only. Review and prepare the discovered backup below. No live data will be replaced.');
     }else if(discovery?.state==='no-backups'){
      setMessage('Original Drive connected read-only. No managed backup sets were found. Check the original backup folder.');
     }else if(discovery?.state==='review-required'){
      setMessage('Original Drive connected read-only. Backup dates or completeness require review. Choose the correct backup manually below.');
     }else{
      setMessage('Drive is connected read-only. Choose Find backups again when the connection returns.');
     }
    }else{if(data.stored!==true||data.readBackVerified!==true)throw Error('Encrypted recovery publication unavailable.');setMessage('Encrypted recovery record verified. Keep your recovery code safe offline.');}
    setRecoveryMode(null);setSaved(false);
   }
  }catch(e){if(!(e instanceof Error&&e.name==='AbortError'))setMessage(e instanceof Error?e.message:'Account operation unavailable.');}
  finally{resetRevoke();setPassword('');setEnrollment('');setApproval('');setRecoveryCode('');setSaved(false);setBusy(false);running.current=false;active.current=null;}
 }
 const input='mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
 const button='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-40';
 return <section className="rounded-xl border border-slate-200 bg-white px-3 py-2 space-y-3">
  <button type="button" disabled={busy} aria-expanded={open} className="flex min-h-8 w-full items-center gap-2 text-left font-semibold text-slate-900" onClick={()=>{if(open){clearSelection();setPending('');setPhase('');setUrl('');setDevice('');setState(null);setMessage('');setOpen(false);}else{setOpen(true);void run('load');}}}><ShieldCheck size={20}/> Business account & device authorization <span className="ml-auto text-xs text-slate-500">{open?'Close':'Open'}</span></button>
  {open&&<div className="space-y-3">
   <p className="text-xs text-slate-600">Connect the registered business account for protected recovery. Your normal offline login and billing are unchanged.</p>
   {!state?.available?<p role="status">{busy?'Checking account settings…':state?.reason==='verify-owner'?'Verify your registered business email in Business email & notifications first.':'Account service is not configured on this installation.'}</p>:<>
    <p className="break-all">Registered owner: <strong>{state.email}</strong></p>
    <label className="block">Current administrator password<input type="password" autoComplete="current-password" maxLength={128} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} className={input}/></label>
    {state.registeredRecoveryTest&&!pending&&!state.devices?.length&&<p>To recover without the old PC, leave the invitation blank. Connect the original Google account and check sign-in status. You will need the authenticator set up before the PC was lost.</p>}
    {!pending?<><label className="block">Enrollment invitation (first connection only)<input type="password" autoComplete="off" maxLength={43} value={enrollment} disabled={busy} onChange={e=>setEnrollment(e.target.value)} className={input}/></label><button className={button} disabled={busy||!password} onClick={()=>void run('start')}>Connect Google account</button>
    {!!state.pending?.length&&<label className="block">Resume pending request<select className={input} value="" disabled={busy} onChange={e=>{setPending(e.target.value);setPhase('waiting');}}><option value="">Choose request</option>{state.pending.map(p=><option key={p.requestId} value={p.requestId}>{p.requestId}</option>)}</select></label>}</>:<>
     {url&&<a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 font-semibold text-blue-700">Open Google sign-in <ExternalLink size={15}/></a>}
     <p className="break-all text-xs">Device request ID: {pending}</p>
     <button className={button} disabled={busy} onClick={()=>void run('status')}>Check sign-in status</button>
     {state.registeredRecoveryTest&&phase==='pending-approval'&&<RegisteredRecovery scope={pending} setup={false} busy={busy} hasPassword={!!password} submit={otp=>void run('recover-registered',otp)}/>}
     {(phase==='pending-approval'||phase==='approved')&&<>{phase==='pending-approval'&&<label className="block">Device approval code<input type="password" autoComplete="off" maxLength={43} value={approval} disabled={busy} onChange={e=>setApproval(e.target.value)} className={input}/></label>}<button className={button} disabled={busy||!password||(phase!=='approved'&&!approval)} onClick={()=>void run('approve')}>Authorize this computer</button></>}
     {phase==='pending-approval'&&<p className="text-xs text-slate-700">Use another authorized computer for this business to approve the request. If the old PC is unavailable, you can use both original encryption keys with the original Google account instead. Email alone cannot unlock a backup.</p>}
     <button className="ml-2 underline text-xs" disabled={busy} onClick={()=>{setPending('');setPhase('');setUrl('');setApproval('');}}>Start again</button>
    </>}
    {!!state.devices?.length&&<div className="space-y-2 border-t pt-3">
     <label className="block">Stored device<select className={input} disabled={busy} value={device} onChange={e=>{clearSelection();setDevice(e.target.value);}}><option value="">Select device</option>{state.devices.map(d=><option key={d.deviceId} value={d.deviceId}>{d.deviceId.slice(0,8)} · expires {new Date(d.expiresAt*1000).toLocaleDateString()}</option>)}</select></label>
     {state.registeredRecoveryTest&&!pending&&device&&!state.readOnlyDrive&&<RegisteredRecovery scope={device} setup busy={busy} hasPassword={!!password} submit={(otp,seed)=>void run('register-phone',otp,seed)}/>}
     <button className={button} disabled={busy||!device} onClick={()=>void run('inspect')}>Verify device authorization{state.registeredRecoveryTest?' and check phone activity':''}</button>
     <div className="rounded-lg border p-3 space-y-2">
      <h4 className="font-semibold">Encrypted backup recovery</h4>
      {!state.readOnlyDrive&&!!device&&!recoveryMode&&<RecoveryKitCheck authToken={authToken} deviceId={device} disabled={busy}/>}
      <p className="text-xs text-slate-600">{state.readOnlyDrive?
       'This PC has a read-only recovery connection. Find backups again using your saved code. This does not restore data or turn on uploads.':
       'On the original PC, protect your backup keys after a verified backup. On a replacement PC, use your saved code to find backups.'}</p>
      <div className="flex flex-wrap gap-2">
       {!state.readOnlyDrive&&<button type="button" className={button} disabled={busy||!device} onClick={()=>{setRecoveryMode('publish');setRecoveryCode('');setSaved(false);}}>Protect existing backup keys</button>}
       <button type="button" className={button} disabled={busy||!device} onClick={()=>{setRecoveryMode('connect');setRecoveryCode('');setSaved(false);}}>{state.readOnlyDrive?'Find backups again':'Connect a replacement computer'}</button>
      </div>
      {recoveryMode&&<>
       {recoveryMode==='publish'&&<button type="button" className={button} disabled={busy} onClick={()=>{const bytes=crypto.getRandomValues(new Uint8Array(32));setRecoveryCode(btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''));setSaved(false);}}>Generate private recovery code</button>}
       <label className="block">{recoveryMode==='publish'?'Recovery code — save securely offline':'Your saved recovery code'}<input type={recoveryMode==='publish'?'text':'password'} autoComplete="off" spellCheck={false} maxLength={43} className={input+' font-mono'} disabled={busy} value={recoveryCode} readOnly={recoveryMode==='publish'} onChange={e=>{setRecoveryCode(e.target.value.trim());setSaved(false);}}/></label>
       <label className="flex gap-2 text-xs"><input type="checkbox" checked={saved} disabled={busy} onChange={e=>setSaved(e.target.checked)}/>{recoveryMode==='publish'?'I saved this code separately and understand that losing every copy may prevent recovery.':state.readOnlyDrive?'I want to check the existing connection and list backups only.':'I will authorize the original Google account for read-only backup access.'}</label>
       <button type="button" className={button} disabled={busy||!device||!password||!saved||recoveryCode.length!==43} onClick={()=>void run(recoveryMode==='publish'?'publish-recovery':'connect-recovery')}>{busy?'Verifying recovery…':recoveryMode==='publish'?'Save encrypted recovery record':state.readOnlyDrive?'Verify and find backups':'Connect original Drive read-only'}</button>
       {recoveryMode==='publish'&&<button type="button" className="ml-2 text-xs underline" disabled={busy||!device||!password} onClick={()=>void run('retry-recovery')}>Retry previously saved record</button>}
       <button type="button" className="ml-2 text-xs underline" disabled={busy} onClick={()=>{setRecoveryMode(null);setRecoveryCode('');setSaved(false);}}>Cancel</button>
      </>}
      {candidate&&candidate.deviceId===device&&<div className="rounded-lg border border-slate-300 bg-slate-50 p-3 space-y-2">
       <h5 className="font-semibold text-sm">Prepare discovered backup</h5>
       <p className="text-xs">{new Date(candidate.capturedAt).toLocaleString('en-LK',{timeZone:'Asia/Colombo'})} · Database and uploads · Not yet tested</p>
       <p className="break-all text-xs text-slate-600">{candidate.stem}</p>
       <p className="text-xs">This selection expires after five minutes. The app checks it again, downloads a separate copy and tests it in isolation. Live data is not replaced.</p>
       <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={trusted} disabled={busy} onChange={e=>setTrusted(e.target.checked)}/>I recognize this backup as my trusted business backup.</label>
       <button type="button" className={button} disabled={busy||!password||!trusted} onClick={()=>void run('prepare-discovered-recovery')}>Verify and prepare this backup</button>
       <button type="button" className="ml-2 text-xs underline" disabled={busy} onClick={()=>{setCandidate(null);setTrusted(false);}}>Choose manually</button>
      </div>}
     </div>
     <label className="block">New computer request ID<input className={input} maxLength={36} disabled={busy} value={target} onChange={e=>setTarget(e.target.value)}/></label>
     <button className={button} disabled={busy||!device||!password||target.trim().length!==36} onClick={()=>void run('issue')}>Issue one-time device approval</button>
     {device&&<div className="rounded-lg border p-3 space-y-2 text-sm">
      <h4 className="font-semibold">Revoke another computer’s recovery access</h4>
      <p className="break-all">Selected device ID <code className="select-all">{device}</code></p>
      <p>Save each computer’s full ID when you approve it. Revoking access blocks future recovery requests. It cannot erase files or keys already copied.</p>
      <button type="button" className={button} disabled={busy||!password} onClick={()=>void run('devices')}>List other approved devices</button>
      {others.map(d=><button type="button" key={d.deviceId} disabled={busy} className={button+' block w-full break-all text-left'} onClick={()=>{setRevokeId(d.deviceId);setConfirmed(false);}}>
       <code>{d.deviceId}</code><span className="block font-normal">Approved {new Date(d.authorizedAt*1000).toLocaleString()} · expires {new Date(d.expiresAt*1000).toLocaleDateString()}</span>
      </button>)}
      <label className="block">Other computer’s full device ID<input className={input} disabled={busy} autoComplete="off" spellCheck={false} maxLength={36} value={revokeId} onChange={e=>{setConfirmed(false);setRevokeId(e.target.value.trim().toLowerCase());}}/></label>
      {revokeId===device?<p role="alert">Choose a different computer.</p>:revokeId.length===36&&<label className="block break-all"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Revoke access for {revokeId}</label>}
      <button type="button" className={button+' text-red-800'} disabled={busy||!password||!confirmed||revokeId===device} onClick={()=>void run('revoke')}>Revoke recovery access</button>
     </div>}
     {issued&&<div className="rounded-lg border p-3"><p className="text-xs">Private approval code — expires within five minutes.</p><code className="block select-all break-all">{issued}</code><button className="mt-2 underline text-xs" onClick={()=>setIssued('')}>Hide code</button></div>}
    </div>}
   </>}
   {message&&<p role="status" className="text-xs text-slate-700">{message}</p>}
   <button className="inline-flex items-center gap-1 text-xs underline" disabled={busy} onClick={()=>void run('load')}><RefreshCw size={13}/> Refresh account status</button>
  </div>}
 </section>;
}
