import React,{useEffect,useState} from 'react';

type EmailStatus={email:string;verified:boolean;enabled:boolean;transportConfigured:boolean;deliveryProtected?:boolean;counts?:Record<string,number>};
type CloudStatus={health:string;lastVerifiedAt:string|null;lockPresent:boolean;requiresReview:boolean;verificationOverdue:boolean};
type Result={kind:'notifications';data:EmailStatus}|{kind:'cloud';data:CloudStatus};

export function AccountServiceStatus({kind,authToken}:{kind:'notifications'|'cloud';authToken:string}){
 const [result,setResult]=useState<Result|null>(null);
 const [loading,setLoading]=useState(true);
 const [revision,setRevision]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  setResult(null);setLoading(true);
  const read=async()=>{
   try{
    const response=await fetch(kind==='notifications'?'/api/admin/business-email':'/api/backup/drive-health',{headers:{Authorization:'Bearer '+authToken},cache:'no-store',signal:controller.signal});
    if(!response.ok)throw Error('Status unavailable');
    const data=await response.json();
    if(kind==='notifications'){
     if(typeof data.email!=='string'||typeof data.verified!=='boolean'||typeof data.enabled!=='boolean'||typeof data.transportConfigured!=='boolean')throw Error('Invalid notification status');
     if(!controller.signal.aborted)setResult({kind,data});
    }else{
     if(typeof data.health!=='string'||typeof data.lockPresent!=='boolean'||typeof data.requiresReview!=='boolean'||typeof data.verificationOverdue!=='boolean')throw Error('Invalid backup status');
     if(!controller.signal.aborted)setResult({kind,data});
    }
   }catch{if(!controller.signal.aborted)setResult(null);}
   finally{if(!controller.signal.aborted)setLoading(false);}
  };
  void read();return ()=>controller.abort();
 },[kind,authToken,revision]);
 const cloud=result?.kind==='cloud'?result.data:null;
 const verified=!!cloud&&cloud.health==='verified'&&!cloud.lockPresent&&!cloud.requiresReview&&!cloud.verificationOverdue&&!!cloud.lastVerifiedAt&&Number.isFinite(Date.parse(cloud.lastVerifiedAt));
 return <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-800/60 p-4 text-sm">
  {loading?<p role="status">Checking status…</p>:!result||result.kind!==kind?<p role="status" className="text-amber-300">Current service status unavailable. Local billing remains independent.</p>:result.kind==='notifications'?<>
   <p className="break-all text-slate-300">Registered recipient: <strong>{result.data.email}</strong></p>
   <p role="status">{!result.data.transportConfigured?'Mail connection not configured':!result.data.verified?'Email verification required':!result.data.deliveryProtected?'Delivery paused pending verification':result.data.enabled?'Automatic invoice queue enabled':'Automatic invoice queue not enabled'}</p>
   <div className="grid grid-cols-2 gap-2">{[['queued','Pending'],['accepted','Accepted by provider'],['uncertain','Needs review'],['blocked','Blocked']].map(([key,label])=><div key={key} className="rounded-lg bg-slate-900 p-3"><p className="text-xs text-slate-400">{label}</p><strong className="text-lg">{result.data.counts?.[key]??'—'}</strong></div>)}</div>
   <p className="text-xs text-slate-400">Provider acceptance is not confirmation of inbox delivery. Use Business email to verify or resume delivery.</p>
  </>:<>
   <p role="status" className={verified?'font-semibold text-emerald-300':'font-semibold text-amber-300'}>{verified?'Cloud backup verified':cloud?.lockPresent?'Backup running or interrupted':cloud?.verificationOverdue?'Cloud verification overdue':cloud?.requiresReview?'Backup requires review':'Cloud verification not confirmed'}</p>
   <p className="text-xs text-slate-300">{cloud?.lastVerifiedAt&&Number.isFinite(Date.parse(cloud.lastVerifiedAt))?'Last recorded verification: '+new Date(cloud.lastVerifiedAt).toLocaleString():'No verified cloud backup time available.'}</p>
   <p className="text-xs text-slate-400">To configure Google Drive, schedules or protected recovery, close My account and open Backup &amp; Recovery when your current work is saved. This status check does not start a backup, restore or change devices.</p>
  </>}
  <button type="button" disabled={loading} onClick={()=>setRevision(n=>n+1)} className="rounded-lg border border-slate-500 px-3 py-2 text-xs font-semibold disabled:opacity-50">Refresh status</button>
 </section>;
}
