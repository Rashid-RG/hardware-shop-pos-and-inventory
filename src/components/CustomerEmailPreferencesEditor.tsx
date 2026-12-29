import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {EditorDialogFrame} from './EditorDialogFrame';
import {UnsavedEditorDialog,type UnsavedEditorDecision} from './UnsavedEditorDialog';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
const options=[['registration','Registration confirmation'],['invoice','Invoice PDF'],['quotation','Quotation PDF'],['payment-receipt','Payment receipts'],['cheque-status','Cheque status'],['upcoming-reminder','Upcoming payment reminders'],['due-reminder','Payment due reminders'],['overdue-reminder','Overdue payment reminders'],['settled-account','Fully settled account'],['monthly-statement','Monthly account statement'],['sales-return','Sales return notifications (including recorded refunds)']] as const;
type Status={invoiceLink?:'queued'|'waiting'|'expired'|'confirmed';email:string;enabled:boolean;kinds:string[];overdueDays:number;reviewStatus:string;deliveryAvailable:boolean;revision:string|null;invoiceTest?:boolean;verificationAvailable?:boolean};
type ConsentReview={state:'review';revision:string;localVerified:boolean;mailbox:'verified'|'awaiting-verification'|'not-confirmed';kind:string|null;permission:'authorized'|'not-confirmed'|'not-checked';reviewRequest:{schema:number;reviewed:boolean;ownerId:string;shopId:string;customerId:string;preferenceRevision:string;email:string;requestedKinds:string[];overdueDays:number}};
const hostedLabels:Record<string,string>={'customer-registration':'Registration','customer-invoice':'Invoice PDF','customer-quotation':'Quotation PDF','customer-payment-receipt':'Payment receipt','customer-fifo-receipt':'Combined collection receipt','customer-cheque-status':'Cheque status','customer-upcoming-reminder':'Upcoming reminder','customer-due-reminder':'Due today reminder','customer-overdue-reminder':'Overdue reminder','customer-settled-account':'Settled account','customer-monthly-statement':'Monthly statement','customer-invoice-cancellation':'Invoice cancellation','customer-partial-return':'Partial return','customer-refund-payment':'Recorded refund'};
const validReview=(v:any,revision:string,shopId:string,customerId:string,email:string):v is ConsentReview=>v?.state==='review'&&v.revision===revision&&typeof v.localVerified==='boolean'&&['verified','awaiting-verification','not-confirmed'].includes(v.mailbox)&&['authorized','not-confirmed','not-checked'].includes(v.permission)&&(v.kind===null||Object.hasOwn(hostedLabels,v.kind))&&v.reviewRequest?.schema===1&&v.reviewRequest.reviewed===false&&v.reviewRequest.shopId===shopId&&v.reviewRequest.customerId===customerId&&v.reviewRequest.preferenceRevision===revision&&v.reviewRequest.email===email&&typeof v.reviewRequest.ownerId==='string'&&Array.isArray(v.reviewRequest.requestedKinds)&&v.reviewRequest.requestedKinds.length<=14&&v.reviewRequest.requestedKinds.every((k:string)=>Object.hasOwn(hostedLabels,k))&&[3,7,14,30].includes(v.reviewRequest.overdueDays);
type DeliveryEntry={kind:string;status:string;createdAt:string;finishedAt:string|null;nextAttemptAt:string|null};
const historyFilters=[['all','All'],['held','Held / deferred'],['accepted','Provider accepted'],['review','Needs review'],['cancelled','Cancelled']] as const;
type HistoryFilter=typeof historyFilters[number][0];
const historyMatches=(entry:DeliveryEntry,filter:HistoryFilter)=>filter==='all'||(filter==='held'?['held','retry','submitting'].includes(entry.status):filter==='review'?['uncertain','review-required'].includes(entry.status):entry.status===filter);
const deliveryLabels:Record<string,string>={held:'Held (not sent)',retry:'Deferred before submission',submitting:'Submission in progress',accepted:'Provider accepted',uncertain:'Uncertain - review required',cancelled:'Cancelled','review-required':'Permission review required'};
type Draft={enabled:boolean;kinds:string[];overdueDays:number;reviewed:boolean;evidence:string};
function displayTime(value:string){
 const instant=new Date(value);
 return Number.isFinite(instant.getTime())?instant.toLocaleString('en-GB',{timeZone:'Asia/Colombo'})+' Sri Lanka time':value;
}
const draftFrom=(s:Status):Draft=>({enabled:s.enabled,kinds:s.kinds,overdueDays:s.overdueDays,reviewed:false,evidence:''});
const valid=(s:unknown):s is Status=>{
 if(!s||typeof s!=='object')return false;
 const x=s as Status;
 return typeof x.email==='string'&&typeof x.enabled==='boolean'&&Array.isArray(x.kinds)&&x.kinds.every(k=>options.some(([id])=>id===k))&&[3,7,14,30].includes(x.overdueDays)&&typeof x.reviewStatus==='string'&&typeof x.deliveryAvailable==='boolean'&&(x.revision===null||typeof x.revision==='string');
};
export function CustomerEmailPreferencesEditor({customerId,customerName,customerEmail,shopId,authToken,canEdit,onClose,onChangeAddress}:{customerId:string;customerName:string;customerEmail:string;shopId:string;authToken:string;canEdit:boolean;onChangeAddress?:()=>void;onClose:()=>void}){
 const [status,setStatus]=useState<Status|null>(null),[draft,setDraft]=useState<Draft|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false),[reload,setReload]=useState(0);
 const [challenge,setChallenge]=useState(''),[code,setCode]=useState(''),[verificationMessage,setVerificationMessage]=useState('');
 const [review,setReview]=useState<ConsentReview|null>(null),[reviewKind,setReviewKind]=useState(''),[reviewMessage,setReviewMessage]=useState('');
 const [history,setHistory]=useState<DeliveryEntry[]|null>(null),[historyError,setHistoryError]=useState(false),[historyReload,setHistoryReload]=useState(0);
 const [historyFilter,setHistoryFilter]=useState<HistoryFilter>('all');
 const visibleHistory=history?.filter(entry=>historyMatches(entry,historyFilter))||[];
 const lock=useRef(false),active=useRef<AbortController|null>(null);
 const endpoint='/api/customers/'+encodeURIComponent(customerId)+'/email-preferences';
 const headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId};
 // Reviewing an existing invoice setup must not start a new consent revision.
 const sameInvoiceSettings=!!status?.invoiceTest&&status.enabled&&status.kinds.includes('invoice')&&
  !!draft?.enabled&&draft.overdueDays===status.overdueDays&&draft.kinds.length===status.kinds.length&&
  draft.kinds.every(kind=>status.kinds.includes(kind));
 const dirty=!sameInvoiceSettings&&!!status&&!!draft&&JSON.stringify(draft)!==JSON.stringify(draftFrom(status));
 const stale=!!status&&status.email!==customerEmail;
 useWorkspaceBlocker(()=>dirty||lock.current||busy);
 useEffect(()=>{
  const controller=new AbortController();active.current=controller;
  setLoading(true);setStatus(null);setDraft(null);setError('');setSaved(false);setChallenge('');setCode('');setVerificationMessage('');setReview(null);setReviewKind('');setReviewMessage('');
  fetch(endpoint,{headers,cache:'no-store',signal:controller.signal}).then(async r=>{const data=await r.json();if(!r.ok||!valid(data))throw Error('Customer email settings unavailable.');if(!controller.signal.aborted){setStatus(data);setDraft(draftFrom(data));}})
   .catch(()=>{if(!controller.signal.aborted)setError('Could not load customer email preferences. Retry before editing.');})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return ()=>{controller.abort();active.current?.abort();};
 },[endpoint,authToken,shopId,reload]);
 useEffect(()=>{
  const controller=new AbortController();setHistoryError(false);
  fetch('/api/customers/'+encodeURIComponent(customerId)+'/email-delivery-history',{headers,cache:'no-store',signal:controller.signal})
   .then(async r=>{const data=await r.json();if(!r.ok||!Array.isArray(data.entries)||data.entries.length>50||data.entries.some((e:DeliveryEntry)=>!e||typeof e.kind!=='string'||!Object.hasOwn(deliveryLabels,e.status)||typeof e.createdAt!=='string'))throw Error('History unavailable');if(!controller.signal.aborted)setHistory(data.entries);})
   .catch(()=>{if(!controller.signal.aborted)setHistoryError(true);});
  return ()=>controller.abort();
 },[customerId,shopId,authToken,historyReload]);
 // Refresh only idle views. Never replace a local edit, OTP challenge or withdrawal.
 useEffect(()=>{
  if(!status||stale||loading||dirty||busy||confirm||challenge||!status.invoiceLink)return;
  const abort=new AbortController();
  let fetching=false;
  const poll=async()=>{
   if(document.hidden||lock.current||fetching||abort.signal.aborted)return;
   fetching=true;
   try{
    const r=await fetch(endpoint,{headers,cache:'no-store',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(7000)])});
    const next=await r.json();
    if(abort.signal.aborted||lock.current||!r.ok||!valid(next))return;
    if(next.invoiceLink!==status.invoiceLink||next.revision!==status.revision||next.enabled!==status.enabled||next.email!==status.email){
     setStatus(next);setDraft(draftFrom(next));setReview(null);
    }
    if(next.invoiceLink==='confirmed')setHistoryReload(n=>n+1);
   }catch{/* Retain the last confirmed view during a disconnection. */}
   finally{fetching=false;}
  };
  const timer=window.setInterval(poll,status.invoiceLink==='confirmed'?30000:8000);
  window.addEventListener('focus',poll);
  return ()=>{window.clearInterval(timer);window.removeEventListener('focus',poll);abort.abort();};
 },[status,stale,loading,dirty,busy,confirm,challenge,authToken,shopId,endpoint]);
 const lastInvoice=history?.find(row=>row.kind==='invoice');
 const verified=!stale&&status?.invoiceLink==='confirmed'&&status.enabled&&status.kinds.includes('invoice');
 const ready=canEdit&&!!status&&!!draft&&!stale&&!loading&&!busy&&!confirm&&dirty&&!!draft.evidence.trim()&&(!draft.enabled||(!!status.email&&draft.reviewed&&draft.kinds.length>0));
 const requestClose=()=>{if(lock.current||busy||confirm)return;if(dirty)setConfirm(true);else onClose();};
 const settle=(choice:UnsavedEditorDecision)=>{
  setConfirm(false);
  if(choice==='discard'){onClose();return;}
  if(choice==='save')requestAnimationFrame(()=>{const form=document.getElementById('ars-customer-email-form');if(form instanceof HTMLFormElement)form.requestSubmit();});
 };
 useEffect(()=>{
  if(busy||confirm)return;
  const handler=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();requestClose();}};
  document.addEventListener('keydown',handler);return()=>document.removeEventListener('keydown',handler);
 });
 async function save(e:React.FormEvent){
  e.preventDefault();if(!ready||lock.current||!status||!draft)return;
  lock.current=true;setBusy(true);setError('');setSaved(false);
  const controller=new AbortController();active.current=controller;
  try{
   const response=await fetch(endpoint,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,body:JSON.stringify({...draft,reviewedEmail:status.email,expectedRevision:status.revision})});
   const data=await response.json();
   if(!response.ok||!valid(data))throw Error(typeof data?.error==='string'?data.error:'Save not confirmed. Reload to review saved preferences.');
   if(!controller.signal.aborted){setStatus({...data,invoiceTest:status.invoiceTest,verificationAvailable:status.verificationAvailable});setDraft(draftFrom(data));setSaved(true);setChallenge('');setCode('');setVerificationMessage('');setReview(null);setReviewKind('');setReviewMessage('');setHistoryReload(n=>n+1);}
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Save not confirmed. Reload before retrying.');}
  finally{lock.current=false;if(!controller.signal.aborted)setBusy(false);}
 }
 async function verifyMailbox(operation:'request'|'confirm'){
  if(!canEdit||!status?.enabled||!status.verificationAvailable||!status.revision||dirty||stale||lock.current||busy||(operation==='confirm'&&(!challenge||!/^\d{6}$/.test(code))))return;
  let checkInvoice=false;
  lock.current=true;setBusy(true);setSaved(false);setVerificationMessage('');setReview(null);setReviewKind('');setReviewMessage('');
  const controller=new AbortController();active.current=controller;
  try{
   const response=await fetch('/api/customers/'+encodeURIComponent(customerId)+'/email-verification/'+operation,{method:'POST',headers:{...headers,'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,body:JSON.stringify({revision:status.revision,...(operation==='confirm'?{challengeId:challenge,code}:{})})});
   const data=await response.json();
   if(controller.signal.aborted)return;
   if(operation==='request'&&(data.state==='accepted'||data.state==='uncertain')&&typeof data.challengeId==='string'){setChallenge(data.challengeId);setCode('');setVerificationMessage(data.state==='accepted'?'Code accepted by mail provider. Ask the customer to check their inbox.':'Delivery uncertain. If the customer receives a code, it can still be confirmed.');}
   else if(operation==='confirm'&&response.ok&&data.state==='verified'){setChallenge('');setCode('');checkInvoice=!!status.invoiceTest&&status.kinds.includes('invoice');setVerificationMessage(checkInvoice?'Mailbox verified. Checking invoice permission…':'Mailbox verified.');}
   else setVerificationMessage(data.state==='not-confirmed'?'Code not confirmed. Check the code and expiration.':'Verification unavailable. Check the address, business authorization and email service. Do not repeatedly request codes.');
  }catch{if(!controller.signal.aborted)setVerificationMessage('Verification result unavailable. Do not assume the code was sent.');}
  finally{setCode('');lock.current=false;if(!controller.signal.aborted)setBusy(false);}
  if(checkInvoice&&!controller.signal.aborted){
   await refreshConsentReview('customer-invoice');
   if(!controller.signal.aborted)setVerificationMessage('Mailbox verified. Check the invoice permission result.');
  }
 }
 async function refreshConsentReview(kind:string|null){
  if(!canEdit||!status?.enabled||!status.verificationAvailable||!status.revision||dirty||stale||lock.current||busy)return;
  if(status.invoiceTest&&status.kinds.includes('invoice')){
   kind='customer-invoice';
   setReviewKind(kind);
  }
  lock.current=true;setBusy(true);setSaved(false);setReviewMessage('');setReview(null);
  const controller=new AbortController();active.current=controller;
  try{
   const response=await fetch('/api/customers/'+encodeURIComponent(customerId)+'/email-verification/status',{method:'POST',headers:{...headers,'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,body:JSON.stringify({revision:status.revision,kind})});
   const data=await response.json();
   if(!response.ok||!validReview(data,status.revision,shopId,customerId,status.email)||data.kind!==kind)throw Error('Hosted review not confirmed.');
   if(!controller.signal.aborted)setReview(data);
  }catch{if(!controller.signal.aborted)setReviewMessage('Hosted review unavailable. No permission has been confirmed.');}
  finally{lock.current=false;if(!controller.signal.aborted)setBusy(false);}
 }
 async function resendLink(){
  if(lock.current||busy||stale||!canEdit||status?.invoiceLink!=='expired')return;
  lock.current=true;setBusy(true);setError('');
  try{
   const response=await fetch('/api/customers/'+encodeURIComponent(customerId)+'/invoice-link',{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({revision:status.revision})});
   if(!response.ok)throw Error();
   setReload(n=>n+1);
  }catch{setError('Could not request a new link. Refresh the status and try again.');}
  finally{lock.current=false;setBusy(false);}
 }
 async function copyReviewRequest(){
  if(!review||!status||dirty||stale||busy||lock.current||review.revision!==status.revision)return;
  try{await navigator.clipboard.writeText(JSON.stringify(review.reviewRequest,null,2));setReviewMessage('Review handoff copied. Share only with the trusted consent operator through a private channel.');}
  catch{setReviewMessage('Clipboard unavailable. No request was copied.');}
 }
 return <>{createPortal(<div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3">
  <EditorDialogFrame title="Customer email preferences" subtitle={customerName} section="Customer communications" closeLabel="Close email preferences" busy={busy} onClose={requestClose}>
   <form id="ars-customer-email-form" onSubmit={save} className="min-h-0 flex flex-1 flex-col text-sm">
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
     {loading&&<p role="status">Loading current preferences…</p>}
     {error&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}
     {saved&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{status?.invoiceTest?'Preferences saved. Check invoice permission above the notification settings.':'Preferences saved. Delivery remains unavailable until independently authorized.'}</p>}
     {status&&draft&&<><section className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
       <h3 className="font-bold text-[#182a45]">Customer email</h3>
       {onChangeAddress&&!dirty&&!stale&&<button type="button" className="rounded-lg border bg-white px-3 py-2 text-xs font-semibold" disabled={busy} onClick={onChangeAddress}>{status.email?'Change email':'Add email'}</button>}
      </div>
      {status.invoiceLink&&!stale&&<div role="status" className="my-3 rounded-xl bg-[#132b48] p-4 text-white">
       <div className="flex flex-wrap items-center justify-between gap-2"><strong>Invoice emails</strong>
        <span className={'rounded-full px-3 py-1 text-xs font-bold '+(verified?'bg-emerald-100 text-emerald-900':'bg-amber-100 text-amber-900')}>{verified?'Email confirmed':status.invoiceLink==='expired'?'Link expired':status.invoiceLink==='queued'?'Queued':status.invoiceLink==='waiting'?'Awaiting confirmation':'Check permission'}</span></div>
       <p className="mt-3">Automatic invoice PDFs · <strong>{verified&&status.invoiceTest?'Enabled for eligible sales':'Off'}</strong></p>
       <p className="mt-2 text-sm text-slate-200">{verified?'You can close this panel.':status.invoiceLink==='waiting'?'Ask the customer to tap Confirm in their email within 10 minutes. This screen updates automatically.':status.invoiceLink==='queued'?'The confirmation email will be requested when connected.':status.invoiceLink==='expired'?'Ask the customer before sending another link.':'Review permissions before sending.'}</p>
       <p className="my-2 text-xs text-slate-200">Billing and printing work without email confirmation.</p>
       {canEdit&&status.invoiceLink==='expired'&&<button type="button" className="ml-2 rounded-lg bg-slate-800 px-3 py-2 text-white" disabled={busy||stale} onClick={()=>void resendLink()}>Send new link</button>}
      </div>}
      {canEdit&&!status.invoiceLink&&status.invoiceTest&&<div className="mb-3 rounded-lg border border-blue-200 bg-blue-50 p-3" role="status">
       <h3 className="font-semibold">Invoice PDF setup</h3>
       <p className="mt-1 text-sm">{stale?'Reopen this customer to review the updated address.':
        !status.email?'Add the customer’s email address in their customer file first.':
        dirty?'Review your changes below. Saving replaces the current consent and requires a new verification.':
        !status.enabled||!status.kinds.includes('invoice')?'With the customer’s permission, select automatic emails and Invoice PDF below. Record the evidence and save once.':
        !status.verificationAvailable?'Verification is temporarily unavailable. Leave the saved preferences unchanged.':
        challenge?'Enter the six digits below within 10 minutes. If expired, reopen this panel and request a new code.':
        !review?'Choose Send verification code with the customer’s permission. For an existing setup, choose Refresh approval status.':
        review.mailbox==='not-confirmed'?'If you already confirmed a code, ask for a consent review before trying again. For a new address, choose Send verification code once.':
        review.mailbox==='awaiting-verification'?'Address approved. Request one verification code from the button below.':
        !review.localVerified?'The mailbox is verified but this PC has no matching confirmation. Ask the administrator to review it before requesting another code.':
        review.permission!=='authorized'?'Mailbox verified. Invoice permission is still unconfirmed. Refresh status before requesting support.':
        'Invoice permission confirmed. The app checks each completed sale before sending. See delivery history below.'}</p>
      </div>}
      <p className="mt-1 break-all text-base font-bold">{status.email||'No email address saved'}</p>
      {!status.invoiceLink&&<><p className="mt-2 text-xs text-slate-600">{status.reviewStatus==='administrator-reviewed'?'Administrator-reviewed consent recorded':'Customer consent review required'} · {status.invoiceTest?'Check mailbox and invoice permission below.':'Mailbox ownership not independently verified.'}</p>
      <p role="status" className="mt-2 font-semibold text-amber-800">{status.invoiceTest?'TEST checks consent and permission before sending an invoice PDF for a new completed sale.':'Automatic delivery unavailable — settings only.'}</p>
      </>}
      {stale&&<p role="alert" className="mt-2 text-rose-800">Customer address changed. Close and reopen the customer file before saving.</p>}
      {canEdit&&!status.invoiceLink&&status.enabled&&status.verificationAvailable&&<div className="mt-3 space-y-2 border-t pt-3">
       <p className="font-semibold">Managed mailbox verification (staging)</p>
       <p className="text-xs text-slate-600">{status.invoiceTest?'Confirm the customer agrees to invoice PDFs. The six-digit code is valid for 10 minutes.':'Save permission first. A reviewed hosted recipient approval is required.'}</p>
       <button type="button" disabled={busy||dirty||stale||!!challenge||(!!status.invoiceTest&&!status.kinds.includes('invoice'))||review?.mailbox==='verified'} onClick={()=>void verifyMailbox('request')} className="rounded-lg border px-3 py-2 disabled:opacity-40">Send verification code</button>
       {challenge&&<div className="flex flex-wrap gap-2"><input aria-label="Customer verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={busy||dirty||stale} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))} className="rounded-lg border p-2" placeholder="6-digit code"/><button type="button" disabled={busy||dirty||stale||code.length!==6} onClick={()=>void verifyMailbox('confirm')} className="rounded-lg border px-3 py-2 disabled:opacity-40">Confirm code</button></div>}
       {verificationMessage&&<p role="status" className="text-xs text-slate-700">{verificationMessage}</p>}
      </div>}
      <details className="mt-2"><summary className="cursor-pointer text-xs font-bold">Advanced settings · Permission checks</summary>
      {canEdit&&status.enabled&&status.verificationAvailable&&<div className="mt-3 space-y-3 border-t pt-3">
       <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Hosted consent and permissions</h3><button type="button" disabled={busy||dirty||stale} onClick={()=>{setReviewKind('');void refreshConsentReview(null);}} className="rounded-lg border px-3 py-2 disabled:opacity-40">Refresh approval status</button></div>
       <p className="text-xs text-slate-600">{status.invoiceTest?'The service checks invoice permission automatically after confirmation. Refreshing status sends no email.':'Local preferences are not hosted approval. Status checks never send email or change permission. Independent operator review remains required.'}</p>
       {review&&!dirty&&!stale&&review.revision===status.revision&&<div className="space-y-2 rounded-lg border bg-white p-3">
        <p>Mailbox: <strong>{review.mailbox==='verified'?'Hosted verified':review.mailbox==='awaiting-verification'?'Approved address — code verification required':'Not confirmed'}</strong></p>
        <p>Independent local evidence: <strong>{review.localVerified?'Retained':'Not confirmed'}</strong></p>
        {!status.invoiceTest&&<><label className="block">Notification to check<select value={reviewKind} disabled={busy} onChange={e=>setReviewKind(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"><option value="">Select notification</option>{review.reviewRequest.requestedKinds.map(k=><option key={k} value={k}>{hostedLabels[k]}</option>)}</select></label>
        <button type="button" disabled={busy||!reviewKind} onClick={()=>void refreshConsentReview(reviewKind)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Check permission</button></>}
        {review.kind===reviewKind&&review.permission!=='not-checked'&&<p role="status" className="text-xs font-semibold">{review.permission==='authorized'?'Hosted permission confirmed at last check. Sending still requires runtime admission.':'Permission not confirmed — review required or service unavailable.'}</p>}
        {!status.invoiceTest&&<><button type="button" disabled={busy} onClick={()=>void copyReviewRequest()} className="block rounded-lg border px-3 py-2">Copy private review handoff</button>
        <p className="text-xs text-slate-500">Contains customer email and requested permissions, not credentials or verification codes. This is not an approval command.</p></>}
       </div>}
       {reviewMessage&&<p role="status" className="text-xs text-slate-700">{reviewMessage}</p>}
      </div>}
      </details>
     </section>
     <section className="rounded-xl border p-4">
      <h3 className="font-bold">Last invoice email</h3>
      <p className="mt-1 text-sm">{historyError?'History unavailable':!history?'Checking…':lastInvoice?deliveryLabels[lastInvoice.status]+' · '+displayTime(lastInvoice.createdAt):'No invoice in recent history'}</p>
      {lastInvoice?.status==='uncertain'&&<p role="alert" className="mt-2 rounded-lg bg-amber-50 p-3 text-amber-950">The email service did not confirm acceptance. Check the original invoice and delivery log before trying again. Do not create another bill.</p>}
      {(historyError||!!history?.length)&&<details className="mt-3"><summary className="cursor-pointer font-semibold text-blue-900">Delivery history</summary>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Email delivery history</h3><button type="button" onClick={()=>setHistoryReload(n=>n+1)} disabled={busy} className="rounded-lg border px-2 py-1 text-xs">Refresh</button></div>
      <p className="mt-1 text-xs text-slate-600">Most recent 50 event notifications. Provider acceptance does not confirm inbox delivery. {status.invoiceTest?'TEST supports invoice PDFs only.':'Automatic sending is unavailable.'}</p>
      {history!==null&&!historyError&&<div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter recent email delivery history">{historyFilters.map(([id,label])=><button key={id} type="button" aria-pressed={historyFilter===id} onClick={()=>setHistoryFilter(id)} className={'rounded-lg border px-3 py-2 text-xs font-semibold '+(historyFilter===id?'bg-slate-800 text-white border-slate-800':'bg-white text-slate-700')}>{label} ({history.filter(entry=>historyMatches(entry,id)).length})</button>)}</div>}
      {history!==null&&!historyError&&<p className="mt-2 text-xs text-slate-500">Showing {visibleHistory.length} of {history.length} recent events. Uncertain deliveries must be reviewed, not automatically resent.</p>}
      {historyError?<p role="status" className="mt-2 text-amber-800">History unavailable. Refresh to retry.</p>:history===null?<p role="status" className="mt-2 text-slate-600">Loading history…</p>:history.length===0?<p className="mt-2 text-slate-600">No event notifications recorded.</p>:visibleHistory.length===0?<p className="mt-2 text-slate-600">No recent events match this filter.</p>:<div className="mt-2 max-h-64 overflow-auto divide-y">{visibleHistory.map((entry,i)=><div key={entry.createdAt+'-'+i} className="py-3 flex flex-wrap justify-between gap-2"><div><p className="font-medium">{entry.kind.replace(/-/g,' ')}</p><p className="text-xs text-slate-500">Recorded: {displayTime(entry.createdAt)}</p>{entry.finishedAt&&<p className="text-xs text-slate-500">Finished: {displayTime(entry.finishedAt)}</p>}{entry.status==='retry'&&entry.nextAttemptAt&&<p className="text-xs text-slate-500">Next automatic check from {displayTime(entry.nextAttemptAt)}. Leave the app running. No manual resend needed.</p>}</div><span className={'h-fit rounded-full px-2 py-1 text-xs font-semibold '+(entry.status==='accepted'?'bg-emerald-50 text-emerald-800':['uncertain','review-required'].includes(entry.status)?'bg-amber-50 text-amber-800':'bg-slate-100 text-slate-700')}>{deliveryLabels[entry.status]}</span></div>)}</div>}
      </details>}
     </section>
     <details open={dirty||(!status.invoiceLink&&!!status.email)||undefined} className="rounded-xl border p-4"><summary className="cursor-pointer font-semibold">Consent and notification settings</summary>
     {(!status.invoiceLink||status.enabled)&&<fieldset disabled={!canEdit||busy||stale} className="space-y-4">
      {!canEdit&&<p className="text-slate-600">Read only. A Super Admin must review and save consent.</p>}
      <label className="flex items-center gap-3 rounded-xl border p-3 font-bold"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked,reviewed:false,evidence:status.invoiceTest?'':draft.evidence})}/>Record permission for automatic customer emails</label>
      <fieldset disabled={!draft.enabled} className="grid gap-2 sm:grid-cols-2">
       <legend className="mb-2 font-semibold">Notification preferences</legend>
       {options.filter(([id])=>!status.invoiceTest||id==='invoice'||draft.kinds.includes(id)).map(([id,label])=><label key={id} className="flex items-center gap-2 rounded-lg border p-3"><input type="checkbox" disabled={!!status.invoiceTest&&id!=='invoice'&&!draft.kinds.includes(id)} checked={draft.kinds.includes(id)} onChange={e=>setDraft({...draft,evidence:status.invoiceTest?'':draft.evidence,kinds:e.target.checked?[...draft.kinds,id]:draft.kinds.filter(k=>k!==id),reviewed:false})}/>{label}</label>)}
      </fieldset>
      {!status.invoiceTest&&<label className="block font-semibold">Overdue reminder frequency<select disabled={!draft.enabled} value={draft.overdueDays} onChange={e=>setDraft({...draft,overdueDays:Number(e.target.value),reviewed:false})} className="mt-1 block w-full rounded-lg border p-2">{[3,7,14,30].map(d=><option key={d} value={d}>Every {d} days</option>)}</select></label>}
      {sameInvoiceSettings?<p className="text-sm text-slate-700">Invoice preferences are already saved. Use Refresh approval status above to check permission. To withdraw permission, turn off automatic customer emails and record the withdrawal.</p>:<>
      {draft.enabled&&<label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3"><input type="checkbox" checked={draft.reviewed} onChange={e=>setDraft({...draft,reviewed:e.target.checked})}/><span>I reviewed this exact address and confirmed the customer's permission for the selected communications. This does not verify mailbox ownership.</span></label>}
      <label className="block font-semibold">Consent or withdrawal evidence<textarea maxLength={500} rows={3} value={draft.evidence} onChange={e=>setDraft({...draft,evidence:e.target.value})} placeholder="Record how and when the customer confirmed or withdrew permission. Do not enter passwords or codes." className="mt-1 block w-full rounded-lg border p-3 font-normal"/><span className="text-xs font-normal text-slate-500">{draft.evidence.length}/500</span></label>
      </>}
     </fieldset>}</details></>}
     {!loading&&!status&&<button type="button" onClick={()=>setReload(x=>x+1)} className="rounded-lg border px-4 py-2">Retry loading</button>}
    </div>
    <footer className="shrink-0 border-t bg-white p-4 flex flex-wrap items-center justify-end gap-2">
     <p role="status" className="mr-auto text-xs text-slate-600">{dirty?'Unsaved changes':'No unsaved changes'}</p>
     <button type="button" disabled={busy} onClick={requestClose} className="rounded-lg border px-4 py-2">Close</button>
     {canEdit&&(dirty||!status?.invoiceLink)&&(!status?.invoiceLink||status.enabled)&&<button type="submit" disabled={!ready} className="rounded-lg bg-[#182a45] px-4 py-2 font-semibold text-white disabled:opacity-40">{busy?'Saving…':'Save preferences'}</button>}
    </footer>
   </form>
  </EditorDialogFrame></div>,document.body)}
  {confirm&&<UnsavedEditorDialog title="Save customer email preferences?" onDecision={settle}/>}
 </>;
}
