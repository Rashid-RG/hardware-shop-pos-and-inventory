import React,{useEffect,useRef,useState} from 'react';
import {ShieldCheck,ExternalLink,RefreshCw} from 'lucide-react';
type Device={deviceId:string;expiresAt:number};
type Status={available:boolean;reason?:string;email?:string;devices?:Device[];pending?:{requestId:string;expiresAt:number}[]};
export function CloudAccountPanel({authToken}:{authToken:string}){
 const [state,setState]=useState<Status|null>(null),[open,setOpen]=useState(false),[password,setPassword]=useState(''),[enrollment,setEnrollment]=useState(''),[approval,setApproval]=useState(''),[pending,setPending]=useState(''),[url,setUrl]=useState(''),[phase,setPhase]=useState(''),[device,setDevice]=useState(''),[target,setTarget]=useState(''),[issued,setIssued]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const running=useRef(false),active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();},[authToken]);
 async function call(action='',body?:object){
  const c=new AbortController();active.current=c;
  const r=await fetch('/api/admin/cloud-account'+(action?'/'+action:''),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+authToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:c.signal});
  const data=await r.json();if(!r.ok)throw Error(typeof data.error==='string'?data.error:'Account connection unavailable.');return data;
 }
 async function run(action:string){
  if(running.current)return;running.current=true;setBusy(true);setMessage('');setIssued('');
  try{
   if(action==='load'){const data=await call();setState(data);if(!device&&data.devices?.length)setDevice(data.devices[0].deviceId);}
   else if(action==='start'){
    const data=await call('start',{currentPassword:password,...(enrollment?{enrollmentCode:enrollment.trim()}:{})});setPending(data.requestId);setUrl(data.authorizationUrl);setPhase('waiting');setMessage('Open the secure Google sign-in page, then check the status.');
   }else if(action==='status'){
    const data=await call('status',{requestId:pending});setPhase(data.status);setMessage(data.status==='pending-approval'?'Google identity verified. A separate device approval code is required.':data.status==='approved'?'Device approved. Confirm your local administrator password to finish.':data.status==='waiting'?'Complete Google sign-in first.':'Sign-in expired or was not confirmed.');
   }else if(action==='approve'){
    const data=await call('approve',{requestId:pending,currentPassword:password,...(approval?{approvalCode:approval.trim()}:{})});setDevice(data.deviceId);setPending('');setUrl('');setPhase('');setState(await call());setMessage('This computer is authorized. Backup recovery is still a separate verified operation.');
   }else if(action==='inspect'){
    const data=await call('inspect',{deviceId:device});setMessage(data.envelopeExists?'Device authorized. An encrypted recovery record exists.':'Device authorized. No encrypted recovery record has been published.');
   }else if(action==='issue'){
    const data=await call('issue',{deviceId:device,requestId:target.trim(),currentPassword:password});setIssued(data.approvalCode);setTarget('');setMessage('Give the single-use approval code only to the replacement computer you intend to authorize.');
   }
  }catch(e){if(!(e instanceof Error&&e.name==='AbortError'))setMessage(e instanceof Error?e.message:'Account operation unavailable.');}
  finally{setPassword('');setEnrollment('');setApproval('');setBusy(false);running.current=false;active.current=null;}
 }
 const input='mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
 const button='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-40';
 return <section className="rounded-xl border bg-white p-4 space-y-3">
  <button type="button" disabled={busy} className="flex w-full items-center gap-2 text-left font-semibold text-slate-900" onClick={()=>{if(open){setOpen(false);setPassword('');setEnrollment('');setApproval('');setIssued('');setUrl('');}else{setOpen(true);void run('load');}}}><ShieldCheck size={20}/> Business account & device authorization <span className="ml-auto text-xs text-slate-500">{open?'Close':'Open'}</span></button>
  {open&&<div className="space-y-3">
   <p className="text-xs text-slate-600">Connect the registered business account for protected recovery. Your normal offline login and billing are unchanged.</p>
   {!state?.available?<p role="status">{busy?'Checking account settings…':state?.reason==='verify-owner'?'Verify your registered business email in Business email & notifications first.':'Account service is not configured on this installation.'}</p>:<>
    <p className="break-all">Registered owner: <strong>{state.email}</strong></p>
    <label className="block">Current administrator password<input type="password" autoComplete="current-password" maxLength={128} value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} className={input}/></label>
    {!pending?<><label className="block">Enrollment invitation (first connection only)<input type="password" autoComplete="off" maxLength={43} value={enrollment} disabled={busy} onChange={e=>setEnrollment(e.target.value)} className={input}/></label><button className={button} disabled={busy||!password} onClick={()=>void run('start')}>Connect Google account</button>
    {!!state.pending?.length&&<label className="block">Resume pending request<select className={input} value="" disabled={busy} onChange={e=>{setPending(e.target.value);setPhase('waiting');}}><option value="">Choose request</option>{state.pending.map(p=><option key={p.requestId} value={p.requestId}>{p.requestId}</option>)}</select></label>}</>:<>
     {url&&<a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 font-semibold text-blue-700">Open Google sign-in <ExternalLink size={15}/></a>}
     <p className="break-all text-xs">Device request ID: {pending}</p>
     <button className={button} disabled={busy} onClick={()=>void run('status')}>Check sign-in status</button>
     {(phase==='pending-approval'||phase==='approved')&&<><label className="block">Device approval code<input type="password" autoComplete="off" maxLength={43} value={approval} disabled={busy} onChange={e=>setApproval(e.target.value)} className={input}/></label><button className={button} disabled={busy||!password||(phase!=='approved'&&!approval)} onClick={()=>void run('approve')}>Authorize this computer</button></>}
     <button className="ml-2 underline text-xs" disabled={busy} onClick={()=>{setPending('');setPhase('');setUrl('');setApproval('');}}>Start again</button>
    </>}
    {!!state.devices?.length&&<div className="space-y-2 border-t pt-3">
     <label className="block">Stored device<select className={input} disabled={busy} value={device} onChange={e=>setDevice(e.target.value)}><option value="">Select device</option>{state.devices.map(d=><option key={d.deviceId} value={d.deviceId}>{d.deviceId.slice(0,8)} · expires {new Date(d.expiresAt*1000).toLocaleDateString()}</option>)}</select></label>
     <button className={button} disabled={busy||!device} onClick={()=>void run('inspect')}>Verify device authorization</button>
     <label className="block">New computer request ID<input className={input} maxLength={36} disabled={busy} value={target} onChange={e=>setTarget(e.target.value)}/></label>
     <button className={button} disabled={busy||!device||!password||target.trim().length!==36} onClick={()=>void run('issue')}>Issue one-time device approval</button>
     {issued&&<div className="rounded-lg border p-3"><p className="text-xs">Private approval code — expires within five minutes.</p><code className="block select-all break-all">{issued}</code><button className="mt-2 underline text-xs" onClick={()=>setIssued('')}>Hide code</button></div>}
    </div>}
   </>}
   {message&&<p role="status" className="text-xs text-slate-700">{message}</p>}
   <button className="inline-flex items-center gap-1 text-xs underline" disabled={busy} onClick={()=>void run('load')}><RefreshCw size={13}/> Refresh account status</button>
  </div>}
 </section>;
}
