import React,{useEffect,useRef,useState} from 'react';
import InvoiceSetupPanel from './InvoiceSetupPanel';
type Status={ownerNotices?:{enabled:boolean;held:number};invoiceSetupId?:string;invoiceReview?:string;ownerProof?:{state:string;expiresAt?:number;checkedAt?:number};managedSignup?:boolean;managedPrepareAvailable?:boolean;managedSetupId?:string;email:string;verified:boolean;enabled:boolean;transportConfigured:boolean;deliveryProtected?:boolean;precisionRepairRequired?:boolean;precisionRepairBlocked?:boolean;managedStaging?:boolean;managedActivated?:boolean;managedEnrollmentAvailable?:boolean;ownerTestAvailable?:boolean;managedActivationAvailable?:boolean;managedDeliverySelected?:boolean;counts?:Record<string,number>};
export type RegistrationVerificationResult={status?:Status;challengeId?:string;message?:string};
// A single promise is created by the successful first login, not by a React
// effect. No password is retained in component state or browser storage.
export async function beginRegistrationEmailVerification(authToken:string,email:string,currentPassword:string):Promise<RegistrationVerificationResult>{
 let status:Status|undefined;
 try{
  const headers={Authorization:'Bearer '+authToken};
  const response=await fetch('/api/admin/business-email',{headers,cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Could not check email setup.');
  status=await response.json() as Status;
  if(status.managedStaging)return {status,message:'Managed verification requires your consent before requesting a code.'};
  if(typeof status.email!=='string'||status.email.toLowerCase()!==email.toLowerCase()||status.verified!==false||status.transportConfigured!==true||status.precisionRepairRequired===true||status.precisionRepairBlocked===true)return {status};
  const sent=await fetch('/api/admin/business-email/request',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({currentPassword,reactivate:false}),cache:'no-store',signal:AbortSignal.timeout(45000)});
  const result=await sent.json();
  if(!sent.ok||typeof result.challengeId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(result.challengeId))throw Error('Automatic verification email could not be confirmed.');
  return {status,challengeId:result.challengeId,message:'Verification email accepted by the provider. Check your inbox.'};
 }catch{return {status,message:'Automatic verification could not be confirmed. You can request a code manually when the connection is available.'};}
}
export default function BusinessEmailPanel({authToken,initiallyOpen=false,onConfigureTransport,registrationVerification,onStatusChange,onBusyChange}:{authToken:string;initiallyOpen?:boolean;onConfigureTransport?:()=>void;registrationVerification?:Promise<RegistrationVerificationResult>|null;onStatusChange?:(status:Status|null)=>void;onBusyChange?:(busy:boolean)=>void}){
 const [open,setOpen]=useState(initiallyOpen),[status,setStatus]=useState<Status|null>(null),[password,setPassword]=useState(''),[code,setCode]=useState(''),[challenge,setChallenge]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [consent,setConsent]=useState(false),[staged,setStaged]=useState(false),[activationConsent,setActivationConsent]=useState(false);
 const [includeInvoices,setIncludeInvoices]=useState(false);
 const running=useRef(false),active=useRef<AbortController|null>(null);
 const codeInput=useRef<HTMLInputElement>(null),invitationInput=useRef<HTMLInputElement>(null);
 const [resume,setResume]=useState(false);
 const [noticePassword,setNoticePassword]=useState(''),[noticeConsent,setNoticeConsent]=useState(false);
 useEffect(()=>{setNoticePassword('');setNoticeConsent(false);},[authToken,status?.managedSetupId,status?.ownerNotices?.enabled]);
 const [useEnrollment,setUseEnrollment]=useState(false);
 const returningOwner=!!status?.ownerTestAvailable&&!useEnrollment&&!challenge&&!staged;
 const showInvitation=!!status?.managedEnrollmentAvailable&&!resume&&!challenge&&!returningOwner;
 const pending=!!challenge||(resume&&!!status?.managedStaging);
 const connected=status?.managedActivated||(!status?.managedStaging&&status?.verified&&status.deliveryProtected);
 const label=status?.managedActivated?'Connected in TEST':connected?'Connected':staged?'Verified in TEST':returningOwner?'Check verification':pending?'Pending verification':status?.managedStaging&&showInvitation?'Invitation required':status?.managedSignup||status?.managedStaging||status?.transportConfigured?'Ready to verify':'Disconnected';
 useEffect(()=>{onStatusChange?.(status);},[status,onStatusChange]);
 useEffect(()=>{onBusyChange?.(busy);return ()=>onBusyChange?.(false);},[busy,onBusyChange]);
 useEffect(()=>{if(open&&challenge&&!busy)codeInput.current?.focus();},[open,challenge,busy]);
 useEffect(()=>()=>{active.current?.abort();},[authToken]);
 useEffect(()=>{
  if(!initiallyOpen)return;
  const controller=new AbortController();
  let cancelled=false;
  setBusy(true);
  const initial=registrationVerification??fetch('/api/admin/business-email',{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:controller.signal})
   .then(async response=>{const result=await response.json();if(!response.ok)throw Error(result.error||'Email status unavailable.');return {status:result} as RegistrationVerificationResult;});
  initial.then(result=>{if(!cancelled){if(result.status)setStatus(result.status);if(result.challengeId)setChallenge(result.challengeId);if(result.message)setMessage(result.message);}})
   .catch(error=>{if(!cancelled)setMessage(error instanceof Error?error.message:'Email status unavailable.');})
   .finally(()=>{if(!cancelled)setBusy(false);});
  return ()=>{cancelled=true;controller.abort();};
 },[authToken,initiallyOpen,registrationVerification]);
 async function request(path:string,body?:object,managed=false){
  const controller=new AbortController();active.current=controller;
  const response=await fetch((managed?'/api/admin/managed-mail-staging':'/api/admin/business-email')+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+authToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:controller.signal});
  const result=await response.json();
  if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Email operation failed.');
  return result;
 }
 async function connectInvoices(){
  const reply=await request('/invoice-review',{currentPassword:password,consent:true,confirmation:'REQUEST CUSTOMER INVOICES ONLY',confirmNewMailboxChecks:true},true);
  setStatus(await request(''));
  setMessage(reply.state==='approved'?'Computer approved. Each customer must agree and confirm their email code.':
   reply.state==='pending'?'Invoice request recorded. Independent approval is pending.':'Approval is unconfirmed. Check with the TEST operator before sending.');
 }
 async function operate(action:'owner-notices'|'invoice-review'|'prepare'|'status'|'request'|'verify'|'inspect'|'activate'|'enroll'){
  if(running.current||busy)return;
  running.current=true;setBusy(true);setMessage('');
  try{
   if(action==='owner-notices'){
    if(!status?.ownerNotices||!noticePassword||!noticeConsent)return;
    const enable=!status.ownerNotices.enabled;
    const result=await request('/owner-notices',{currentPassword:noticePassword,enable,consent:true,
     confirmation:enable?'ENABLE FUTURE OWNER NOTICES':'PAUSE OWNER NOTICES'},true);
    if(result.enabled!==enable)throw Error('Owner choice unconfirmed.');
    setStatus(await request(''));
    setMessage(enable?'New owner notifications enabled. Earlier messages remain held.':'Owner notifications paused. No queued messages were deleted.');
    return;
   }
   if(action==='invoice-review'){
    if(!status?.ownerProof||!activationConsent||!password)return;
    setActivationConsent(false);
    await connectInvoices();
    return;
   }
   if(action==='status'){
    const next=await request('');
    if(next.email!==status?.email||next.managedStaging!==status?.managedStaging||next.managedActivated!==status?.managedActivated){
     setChallenge('');setCode('');setUseEnrollment(false);setResume(false);setStaged(false);setIncludeInvoices(false);setActivationConsent(false);setConsent(false);
     if(invitationInput.current)invitationInput.current.value='';
    }
    setStatus(next);
    return;
   }
   if(status?.managedSignup&&action==='request'){
    if(!consent||!password)return;
    setConsent(false);
    if(!status.managedStaging){
     const reply=await request('/prepare-test',{currentPassword:password,consent:true,signup:true});
     if(active.current?.signal.aborted)return;
     if(reply.prepared!==true)throw Error('Could not prepare email verification. Refresh status.');
     const next=await request('');
     if(active.current?.signal.aborted)return;
     setStatus(next);
     if(next.email!==status.email||!next.managedSignup||!next.managedStaging)throw Error('Account changed. Check the address before requesting a code.');
    }
   }
   if(action==='prepare'){
    if(!status?.managedPrepareAvailable||!consent||!password)return;
    const reply=await request('/prepare-test',{currentPassword:password,consent:true});
    if(reply.prepared!==true)throw Error('Refresh the managed email setup status.');
    setConsent(false);setStatus(await request(''));setMessage('Setup ID created. Ask the TEST operator for a private invitation. No email was sent.');return;
   }
   if(status?.managedStaging&&action==='enroll'){
    const input=invitationInput.current;
    if(!status.managedEnrollmentAvailable||!consent||!password||!input?.value.trim())return;
    const invitation=input.value;input.value='';
    const result=await request('/enroll',{currentPassword:password,consent:true,invitation},true);
    if(active.current?.signal.aborted)return;
    if(result.state!=='enrolled-staging'){setMessage('Check the invitation with support. No code was requested.');return;}
    setResume(true);setConsent(false);
    // One explicit click authorizes enrollment and a single OTP request.
    // Never retry an uncertain response or send from a component effect.
    action='request';
   }
   if(status?.managedStaging&&action==='activate'){
    if(!activationConsent||!staged||!status.managedActivationAvailable||!password)return;
    const result=await request('/activate',{currentPassword:password,confirmation:'ACTIVATE NEW MANAGED NOTIFICATIONS',ownerTestDelivery:status.ownerTestAvailable===true&&activationConsent},true);
    if(result.state!=='activated-staging')throw Error('Activation could not be confirmed.');
    if(active.current?.signal.aborted)return;
    const setupInvoices=status.managedSignup&&includeInvoices;
    setActivationConsent(false);setIncludeInvoices(false);setStaged(false);
    const activated=await request('');
    if(active.current?.signal.aborted)return;
    setStatus(activated);
    if(setupInvoices){
     if(!activated.managedActivated||!activated.ownerProof||activated.email!==status.email||activated.managedSetupId!==status.managedSetupId){
      setMessage('Owner enabled. Refresh status before connecting invoice email.');return;
     }
     try{await connectInvoices();}
     catch(error){setMessage('Owner enabled. '+(error instanceof Error?error.message:'Check invoice status.'));}
     return;
    }
    setMessage('Owner enabled. Customer invoice email settings are unchanged.');return;
   }
   if(status?.managedStaging||status?.managedSignup){
    const result=await request(action==='request'?'/request':action==='verify'?'/confirm':'/inspect',{...(status.managedSignup&&action==='verify'?{}:{currentPassword:password}),...(action==='request'?{consent}:action==='verify'?{challengeId:challenge,code}:{})},true);
    if(result.state==='verified-staging'){setStaged(true);setChallenge('');setCode('');setMessage('Managed email verified in staging. Automatic delivery is not activated.');}
    else if(['accepted','uncertain'].includes(result.state)&&typeof result.challengeId==='string'){setChallenge(result.challengeId);setCode('');setMessage(status.managedSignup?'If this address is eligible, a code will arrive shortly. Check spam and wait at least one minute before requesting another.':result.state==='accepted'?'Verification email accepted by provider. Check your inbox.':'Delivery could not be confirmed. Check your inbox before requesting another code.');}
    else setMessage(result.state==='not-confirmed'?'Verification not confirmed. Check your code or request another after the cooldown.':status.managedSignup?'The verification service is unavailable. Check your connection and refresh status.':'Enrollment requires review. Do not repeat a send automatically.');
    return;
   }
   if(action==='request'){
    const result=await request('/request',{currentPassword:password,reactivate:(status?.verified===true&&!status.deliveryProtected)||status?.precisionRepairRequired===true});
    setChallenge(result.challengeId);setCode('');setMessage('Verification code requested. Check your inbox.');
   }
   if(action==='verify'){
    const result=await request('/verify',{challengeId:challenge,code,reactivate:(status?.verified===true&&!status.deliveryProtected)||status?.precisionRepairRequired===true,confirmation:'RESUME NEW NOTIFICATIONS ONLY'});
    setChallenge('');setCode('');
    setStatus(await request(''));
    setMessage(result.reactivated?(result.deliveryProtected?'Notifications resumed for new events. Older pending messages are held for review.':'Delivery remains paused; refresh and review protection.'):result.welcomeAccepted?'Email verified. Welcome email accepted by the provider.':'Email verified. Welcome email delivery was not confirmed.');
   }
  }catch(error){if(!(error instanceof Error&&error.name==='AbortError'))setMessage(error instanceof Error?error.message:'Email operation unavailable.');}
  finally{setPassword('');setBusy(false);running.current=false;active.current=null;if(action==='owner-notices'){setNoticePassword('');setNoticeConsent(false);}}
 }
 return <section className="border-t border-slate-700 pt-3 text-xs text-slate-200">
  <button aria-expanded={open} type="button" className="text-sm font-semibold text-amber-300" disabled={busy} onClick={()=>{if(open){setOpen(false);setPassword('');setCode('');setChallenge('');setStatus(null);setConsent(false);setStaged(false);setIncludeInvoices(false);setActivationConsent(false);setUseEnrollment(false);setResume(false);setMessage('');}else{setOpen(true);void operate('status');}}}>{open?'Connection and verification':'Show connection and verification'}</button>
  {open&&<div className="mt-2 space-y-3 rounded-xl bg-slate-800 p-3">
   {status?.invoiceSetupId&&<InvoiceSetupPanel setupId={status.invoiceSetupId} authToken={authToken} email={status.email} onBusyChange={setBusy}/> }
   {status&&(!status.invoiceSetupId||!status.managedActivated)?<><div className="flex flex-wrap items-center justify-between gap-2">
    <div className="min-w-0"><p className="text-slate-400">Registered email</p><strong className="break-all text-sm text-white">{status.email}</strong></div>
    <span role="status" className={'rounded-full px-3 py-1 font-semibold '+(connected||staged?'bg-emerald-950 text-emerald-300':'bg-slate-900 text-amber-300')}>{label}</span>
   </div>{status.precisionRepairRequired&&<p role="alert" className="text-amber-300">Existing verification needs an identity precision repair. Confirm your current password and a new email code. Only new notifications will resume; older pending messages remain held for review.</p>}{!status.managedStaging&&status.verified&&!status.deliveryProtected&&<p role="status" className="text-amber-300">Automatic delivery is paused. Confirm your password and email code to resume new notifications only. Older pending notifications will be held for review, not resent.</p>}
   {status.managedPrepareAvailable&&<form className="space-y-3 rounded-xl border border-slate-600 p-4" onSubmit={event=>{event.preventDefault();void operate('prepare');}}>
    <strong>Set up managed email on this TEST computer</strong>
    <p>Use the approved RS Nextward mail profile in Downloads. A private installation invitation is required before the first code can be sent.</p>
    <label className="block"><input type="checkbox" required checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> Create an installation ID on this PC. This step sends no email.</label>
    <label className="block">Current administrator password<input type="password" required autoComplete="current-password" className="block w-full rounded bg-slate-900 p-3" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
    <button type="submit" className="rounded bg-amber-400 p-3 font-bold text-slate-900 disabled:opacity-50" disabled={busy||!consent||!password}>Set up managed email</button>
   </form>}
   {status.managedActivated?<div className="space-y-2 rounded-xl border border-slate-600 bg-slate-900/60 p-4"><p className="font-bold text-amber-300">Managed email · Staging owner retained</p>
    {!status.ownerProof&&<p role="status" className="text-amber-200">Invoice approval is unavailable. This PC could not confirm an eligible TEST owner profile. Refresh status or request a setup review.</p>}
    {status.ownerProof&&<div role="status" className="rounded-lg bg-slate-950 p-3 text-sm">
     <strong>Business email authorization</strong>
     <p>{status.ownerProof.state==='current'?'Verified at last check. This PC will try to renew automatically during the final week.':
      status.ownerProof.state==='due'?'Renewal is due. Keep the ERP online. If the expiry date does not change, request a review.':
      status.ownerProof.state==='pending'?'Waiting for the next background check.':'Could not confirm authorization. Check your connection. The ERP will retry automatically.'}</p>
     {status.ownerProof.expiresAt&&<p>Valid until {new Date(status.ownerProof.expiresAt*1000).toLocaleString()}</p>}
     {status.ownerProof.checkedAt&&<p>Last checked {new Date(status.ownerProof.checkedAt).toLocaleString()}</p>}
     <p className="mt-3 font-semibold">Customer invoice PDFs</p>
     {status.invoiceReview==='approved'?<p>Computer approved. Save consent and confirm the customer’s email code to enable invoice PDFs.</p>:
      <details className="mt-2"><summary className="cursor-pointer text-amber-300">{status.invoiceReview?'Check invoice approval':'Request invoice delivery'}</summary>
       <p>Connect this TEST computer once. Other businesses may need independent approval. Saved preferences alone cannot enable delivery. Each new customer must confirm invoice emails with a code.</p>
       <label className="my-2 flex items-start gap-2"><input type="checkbox" checked={activationConsent} disabled={busy} onChange={e=>setActivationConsent(e.target.checked)}/>I authorize new mailbox checks and automatic invoice PDFs for consenting, verified customers once this computer is approved.</label>
       <label>Administrator password<input className="my-2 block w-full rounded bg-slate-800 p-2" type="password" autoComplete="current-password" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
       <button type="button" disabled={!activationConsent||!password||busy} onClick={()=>void operate('invoice-review')} className="rounded bg-amber-400 p-2 font-bold text-slate-950 disabled:opacity-50">Request or check approval</button>
      </details>}

    </div>}
    {status.ownerNotices&&<section className="space-y-2 rounded border border-slate-500 p-3">
     <h5 className="font-semibold">Automatic owner notifications · TEST</h5>
     <p>Held for review · {status.ownerNotices.held}. Earlier messages stay in the protected queue. ARS won’t send them automatically.</p>
     <details><summary className="cursor-pointer">{status.ownerNotices.enabled?'Pause new notifications':'Enable future notifications'}</summary>
      <p className="my-2">The TEST service must approve this owner and computer separately. This setting concerns invoices, payments, purchases, returns and summaries sent to the verified business owner. Customer delivery is unchanged.</p>
      <label className="block"><input type="checkbox" checked={noticeConsent} disabled={busy} onChange={e=>setNoticeConsent(e.target.checked)}/> {status.ownerNotices.enabled?'Pause automatic owner delivery.':'Send only new events to my verified business email.'}</label>
      <label className="block">Administrator password<input type="password" autoComplete="current-password" maxLength={128} className="block w-full rounded bg-slate-950 p-2" disabled={busy} value={noticePassword} onChange={e=>setNoticePassword(e.target.value)}/></label>
      <button type="button" disabled={busy||!noticeConsent||!noticePassword} className="mt-2 rounded bg-amber-400 p-2 font-bold text-slate-950 disabled:opacity-50" onClick={()=>void operate('owner-notices')}>Confirm owner preference</button>
     </details>
    </section>}
    <p role="status">{status.managedDeliverySelected?'Staging delivery selected; current service authorization and actual delivery are not confirmed.':'Owner notifications remain disabled.'}</p><p>No SMTP fallback. Existing notifications stay in the protected queue.</p><div className="grid grid-cols-2 gap-2">{[['queued',status.ownerNotices?'Pending after holds':'Pending'],['accepted','Accepted by provider'],['uncertain','Needs review'],['blocked','Blocked']].map(([key,label])=><div key={key} className="rounded bg-slate-900 p-2">{label}<strong className="block text-lg">{key==='queued'&&status.ownerNotices?Math.max(0,(status.counts?.queued||0)-status.ownerNotices.held):status.counts?.[key]||0}</strong></div>)}</div></div>:status.managedStaging||status.managedSignup?<form onSubmit={event=>{event.preventDefault();if(returningOwner){if(!busy&&password)void operate('inspect');return;}if(!busy&&(password||(status.managedSignup&&challenge))&&!staged&&(challenge?code.length===6:consent))void operate(challenge?'verify':showInvitation?'enroll':'request');}} className="space-y-3 rounded-xl border border-slate-600 bg-slate-900/60 p-4">
    <p className="text-xs font-bold uppercase tracking-wide text-amber-300">RS Nextward · TEST</p>
    <h4 className="text-base font-bold text-white">{staged?'Email verified':returningOwner?'Confirm your saved verification':challenge?'Check your inbox':showInvitation?'Connect business email':'Verify your business email'}</h4>
    {status.managedSignup&&!staged&&<details className="rounded border border-slate-500 p-3">
     <summary className="cursor-pointer text-amber-300">Already registered on another computer?</summary>
     <p>Moving a TEST account requires a reviewed replacement and a new email code. Keep the old computer and both backup keys until recovery is verified.</p>
     {status.managedSetupId?<p className="break-all">Give support only this new setup ID for review <code>{status.managedSetupId}</code>. After approval request a fresh code with the original email. Confirming it retires the old email authorization and pauses invoice delivery. Disconnect the old PC from Google separately.</p>:<p>Use the original address and request a code once to create a setup ID. Reopen Business email to see it. Never share your password, code or backup keys.</p>}
    </details>}
    {showInvitation&&status.managedSetupId&&<p className="break-all">TEST installation ID <code>{status.managedSetupId}</code></p>}
    {returningOwner&&<p className="text-amber-200">Already verified on this PC? Enter your administrator password to check the saved connection. This check sends no email.</p>}
    {!staged&&!returningOwner&&<p className="leading-relaxed">{challenge?'Enter the six-digit code sent to the address above. It expires in 10 minutes.':status.managedSignup?'We will send one code to your registered business email.':showInvitation?'Confirm the address above and paste the one-time invitation for this installation.':'Confirm the address above. Only an authorized installation can request a code.'} Verification does not enable invoice delivery or password recovery.</p>}
    {staged?<><p role="status" className="text-emerald-300">Email verified in staging. Automatic delivery remains disabled.</p>{!status.managedActivationAvailable&&<p>New Google Drive backups require an enabled business email owner. TEST verification alone does not enable backup setup.</p>}{status.managedActivationAvailable&&<div className="space-y-3 border-t border-slate-600 pt-3"><label className="flex items-start gap-2"><input type="checkbox" checked={activationConsent} disabled={busy} onChange={e=>setActivationConsent(e.target.checked)}/>{status.managedSetupId?'Enable this verified owner for Google Drive and allow automatic email authorization renewal on this PC. Owner notifications stay off. New notifications may be queued locally.':'I authorize Cloudflare and Brevo to send a welcome email and new invoice PDFs, customer and supplier payments, refunds, returns, purchase orders and daily summaries to the registered TEST owner.'}</label>{status.managedSignup&&<label className="flex items-start gap-2"><input type="checkbox" checked={includeInvoices} disabled={busy} onChange={e=>setIncludeInvoices(e.target.checked)}/>Also set up automatic invoice PDFs on this PC for customers who give permission and verify their email. Preapproved businesses connect automatically after a fresh owner code.</label>}<label className="block">Current administrator password<input type="password" autoComplete="current-password" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} className="mt-2 block w-full rounded-lg border border-slate-500 bg-slate-950 p-3"/></label><button type="button" disabled={busy||!password||!activationConsent} onClick={()=>void operate('activate')} className="w-full rounded-lg bg-amber-400 p-3 font-bold text-slate-900 disabled:opacity-50">{status.managedSetupId?'Enable verified owner':'Activate staging notifications'}</button></div>}</>:returningOwner?<><label className="block">Current administrator password<input type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} className="mt-2 block w-full rounded-lg border border-slate-500 bg-slate-950 p-3"/></label>
     <button type="submit" disabled={busy||!password} className="w-full rounded-lg bg-amber-400 p-3 font-bold text-slate-900 disabled:opacity-50">Check previously completed verification</button>
     <button type="button" disabled={busy} onClick={()=>{setUseEnrollment(true);setPassword('');setConsent(false);setMessage('');}} className="underline">Show invitation and verification options</button></>:<>
     {!challenge&&<label className="flex items-start gap-2"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/>{showInvitation?'I authorize RS Nextward to connect this installation and send one verification code to the address above through its email provider.':'I agree to RS Nextward and its email provider processing this verification email.'}</label>}
     {showInvitation&&<label className="block">Installation invitation<input ref={invitationInput} required pattern=".*\S.*" type="password" autoComplete="off" spellCheck={false} maxLength={2048} disabled={busy} className="mt-2 block w-full rounded-lg border border-slate-500 bg-slate-950 p-3"/></label>}
     {challenge&&<label className="block">Verification code<input ref={codeInput} type="text" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} value={code} disabled={busy} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} className="mt-2 block w-full rounded-lg border border-slate-500 bg-slate-950 p-3 text-center tracking-widest"/></label>}
     {!(status.managedSignup&&challenge)&&<label className="block">Current administrator password<input type="password" required autoComplete="current-password" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} className="mt-2 block w-full rounded-lg border border-slate-500 bg-slate-950 p-3"/></label>}
     <button type="submit" disabled={busy||(!(status.managedSignup&&challenge)&&!password)||(challenge?code.length!==6:!consent)} className="w-full rounded-lg bg-amber-400 p-3 font-bold text-slate-900 disabled:opacity-50">{busy?'Checking…':challenge?'Verify email':showInvitation?'Connect and send verification code':status.managedSignup?'Send verification code':'Send verification code (OTP)'}</button>
     {challenge&&<button type="button" disabled={busy} onClick={()=>{setChallenge('');setCode('');setConsent(false);setMessage('Request a new code only after the cooldown.');}} className="underline">Request another code</button>}
     {!challenge&&status.managedEnrollmentAvailable&&<button type="button" disabled={busy} onClick={()=>{setResume(!resume);setConsent(false);setPassword('');setMessage('');}} className="block underline">{showInvitation?'Already connected? Continue verification':'Use an installation invitation'}</button>}
     {(!status.managedSignup||status.managedStaging&&!challenge)&&<button type="button" disabled={busy||!password} onClick={()=>void operate('inspect')} className="block underline disabled:opacity-50">Check previously completed verification</button>}
    </>}
   </form>:status.precisionRepairBlocked?<p role="alert" className="text-amber-300">Existing verification requires protected maintenance review. The original delivery evidence could not be confirmed. Do not register again; billing and local backups remain available.</p>:status.verified&&status.deliveryProtected?<><p className="text-emerald-300">Email verified {status.enabled?'· owner notifications enabled':''}</p>
    <div className="grid grid-cols-2 gap-2">{[['queued','Pending'],['accepted','Accepted by provider'],['uncertain','Needs review'],['blocked','Blocked']].map(([key,label])=><div key={key} className="rounded bg-slate-900 p-2">{label}<strong className="block text-lg">{status.counts?.[key]||0}</strong></div>)}</div><p>Provider acceptance is not confirmation of inbox delivery.</p></>:status.managedPrepareAvailable?null:!status.transportConfigured?<div className="space-y-2"><p className="text-amber-300">RS Nextward email setup is required on this PC.</p><p>Ask your installer to enable managed email, then refresh status. No email has been sent. Offline billing remains available.</p>{onConfigureTransport&&<button type="button" onClick={onConfigureTransport} className="underline">Open business email settings</button>}</div>:challenge?<form onSubmit={event=>{event.preventDefault();if(!busy&&code.length===6)void operate('verify');}} className="space-y-3 rounded-xl border border-slate-600 bg-slate-900/60 p-4">
    <div><p className="text-[10px] font-bold uppercase tracking-wide text-amber-300">Step 2 of 2 · Email code</p><h4 className="mt-1 text-base font-bold text-white">{(status.verified||status.precisionRepairRequired)?'Confirm notification delivery':'Verify your business email'}</h4><p className="mt-1 text-xs text-slate-300">Enter the six-digit code from your registered inbox. Check spam if you cannot find it.</p></div>
    <label className="block text-sm font-semibold">Verification code<input ref={codeInput} type="text" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} disabled={busy} placeholder="000000" className="mt-2 block w-full rounded-xl border border-slate-500 bg-slate-950 px-3 py-3 text-center font-mono text-2xl tracking-[0.35em] text-white focus:border-amber-400 focus:outline-none"/></label>
    <button type="submit" disabled={busy||code.length!==6} className="w-full rounded-lg bg-amber-400 px-3 py-3 text-sm font-bold text-slate-900 disabled:opacity-50">{busy?'Verifying…':(status.verified||status.precisionRepairRequired)?'Resume new notifications only':'Verify email'}</button>
    <button type="button" disabled={busy} onClick={()=>{setChallenge('');setCode('');setMessage('');}} className="text-xs font-semibold underline">Request another code</button>
   </form>:<form onSubmit={event=>{event.preventDefault();if(!busy&&password)void operate('request');}} className="space-y-3 rounded-xl border border-slate-600 bg-slate-900/60 p-4">
    <div><p className="text-[10px] font-bold uppercase tracking-wide text-amber-300">Step 1 of 2 · Confirm identity</p><h4 className="mt-1 text-base font-bold text-white">Send a verification code</h4><p className="mt-1 text-xs text-slate-300">{(status.verified||status.precisionRepairRequired)?'Reverify the original business email to protect notification delivery on this computer.':'Verify your email once to enable automatic invoice notifications.'} Offline billing will continue.</p></div>
    <label className="block text-sm font-semibold">Current administrator password<input required type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} disabled={busy} className="mt-2 block w-full rounded-xl border border-slate-500 bg-slate-950 p-3 text-sm focus:border-amber-400 focus:outline-none"/></label>
    <button type="submit" disabled={busy||!password} className="w-full rounded-lg bg-amber-400 px-3 py-3 text-sm font-bold text-slate-900 disabled:opacity-50">{busy?'Requesting code…':'Send verification code'}</button>
   </form>}
   </>:status?.invoiceSetupId?null:<p>{busy?'Checking email settings…':'Email status unavailable.'}</p>}
   {message&&<p role="status" aria-live="polite" className="rounded-lg border border-slate-600 bg-slate-900 p-3 text-sm leading-relaxed">{message}</p>}<button type="button" disabled={busy} onClick={()=>void operate('status')} className="block underline">Refresh status</button>
  </div>}
 </section>;
}
