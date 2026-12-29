import React,{useState,useRef} from 'react';
type RecoveryEntry={stem:string;capturedAt:string|null;includesUploads:boolean};
type Result={id:string;stem:string;archive:string;folder:string;verifiedAt:string;bytes:number;includesUploads:boolean;restored:false};
export function CloudRecoveryDownloadPanel({autoDiscover=false,authToken,disabled,connected,canRestore,onSelectCopy,onGuidedPrepare}:{autoDiscover?:boolean;authToken:string;disabled:boolean;connected:boolean;canRestore:boolean;onSelectCopy:(copy:{stem:string;id:string})=>void;onGuidedPrepare?:(stem:string)=>void}){
 const [copies,setCopies]=useState<{stem:string;id:string;verifiedAt:string;bytes:number}[]>([]);
 const [sets,setSets]=useState<string[]>([]),[selected,setSelected]=useState(''),[result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [entries,setEntries]=useState<RecoveryEntry[]>([]),[latest,setLatest]=useState<RecoveryEntry|null>(null);
 const locked=useRef(false);
 const discovered=useRef(false);
 React.useEffect(()=>{
  if(!autoDiscover||disabled||!connected||!canRestore||discovered.current||locked.current)return;
  discovered.current=true;void run(false);
 },[autoDiscover,disabled,connected,canRestore]);
 async function run(download:boolean,useLatest=false){
  if(locked.current||disabled||!connected||(download&&(useLatest?!latest:!sets.includes(selected))))return;
  locked.current=true;setBusy(true);setError('');
  if(download)setResult(null);
  else{setSelected('');setSets([]);setEntries([]);setLatest(null);}
  try{
   const r=await fetch('/api/backup/'+(download?'cloud-recovery-download':'cloud-recovery-sets'),{method:download?'POST':'GET',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},cache:'no-store',...(download?{body:JSON.stringify(useLatest?{confirmation:'DOWNLOAD LATEST DATED COPY'}:{stem:selected,confirmation:'DOWNLOAD VERIFIED COPY'})}:{})});
   const data=await r.json();if(!r.ok)throw Error(data.error||'Cloud recovery unavailable.');
   if(download){if(!data.success||data.restored!==false||typeof data.folder!=='string'||typeof data.id!=='string'||typeof data.stem!=='string')throw Error('Download result unavailable.');setResult(data);}
   else{if(!Array.isArray(data.sets)||data.sets.some((s:unknown)=>typeof s!=='string'))throw Error('Invalid backup list.');setSets(data.sets);if(Array.isArray(data.entries))setEntries(data.entries);if(data.latest&&data.sets.includes(data.latest.stem))setLatest(data.latest);if(!data.sets.length)setError('No managed encrypted backup sets found.');}
  }catch(e){setError(e instanceof Error?e.message:'Cloud recovery unavailable.');}
  finally{locked.current=false;setBusy(false);}
 }
 async function refreshCopies(){
  if(locked.current||disabled||!canRestore)return;
  locked.current=true;setBusy(true);setError('');
  try{const r=await fetch('/api/backup/downloaded-recovery-copies',{headers:{Authorization:'Bearer '+authToken},cache:'no-store'});const d=await r.json();if(!r.ok||!Array.isArray(d.copies))throw Error(d.error||'Unable to list retained copies.');setCopies(d.copies);if(!d.copies.length)setError('No retained recovery copies with verification receipts.');}catch(e){setError(e instanceof Error?e.message:'Recovery list unavailable.');}finally{locked.current=false;setBusy(false);}
 }
 return <section className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
  <h4 className="font-semibold text-sm">Download from Google Drive</h4><p className="text-xs">Retrieve and verify a separate local recovery copy. This does not restore the database or replace any local backup.</p>
  <button type="button" disabled={disabled||busy||!connected} onClick={()=>void run(false)} className="rounded border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-40">Find encrypted backups</button>
  {latest&&<div className="rounded-lg border border-slate-300 bg-white p-3 text-xs space-y-2">
   <strong>Newest dated backup</strong>
   <p>{latest.capturedAt?new Date(latest.capturedAt).toLocaleString('en-LK',{timeZone:'Asia/Colombo'}):'Unknown date'} · {latest.includesUploads?'Database and uploads':'Database only'}</p>
   {canRestore&&onGuidedPrepare&&<>
    <p>Confirm the backup belongs to your business. ARS will download this copy, test it separately and compare record counts with this PC.</p>
    <button type="button" disabled={disabled||busy||!connected} onClick={()=>onGuidedPrepare(latest.stem)} className="mr-2 rounded bg-slate-900 px-3 py-2 font-semibold text-white disabled:opacity-40">Test this Google Drive backup</button>
   </>}
   <button type="button" disabled={disabled||busy||!connected} onClick={()=>void run(true,true)} className="rounded border bg-white px-3 py-2 font-semibold disabled:opacity-40">Download newest copy only</button>
   <p>The download-only option checks the newest dated copy at download time. It does not run a restore test.</p>
  </div>}
  {!!sets.length&&!latest&&<p className="text-xs text-amber-800">No unambiguous newest dated backup. Choose the correct backup manually.</p>}
  {!!sets.length&&<><label className="block text-xs">Other Google Drive backups<select value={selected} disabled={busy||disabled} onChange={e=>setSelected(e.target.value)} className="block w-full rounded border p-2"><option value="">Select backup</option>{(entries.length?entries:sets.map(stem=>({stem,capturedAt:null,includesUploads:stem.endsWith('-with-uploads')}))).map(e=><option key={e.stem} value={e.stem}>{e.capturedAt?new Date(e.capturedAt).toLocaleString('en-LK',{timeZone:'Asia/Colombo'})+' · ':''}{e.includesUploads?'With uploads':'Database only'} · {e.stem}</option>)}</select></label><button type="button" disabled={disabled||busy||!connected||!selected} onClick={()=>void run(true)} className="rounded bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">Download and verify copy</button>{canRestore&&onGuidedPrepare&&<button type="button" disabled={disabled||busy||!connected||!selected} onClick={()=>onGuidedPrepare(selected)} className="rounded border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-40">Test selected Google Drive backup</button>}</>}
  {canRestore&&<><button type="button" disabled={disabled||busy} onClick={()=>void refreshCopies()} className="rounded border bg-white px-3 py-2 text-xs font-semibold">Find downloaded recovery copies</button>{copies.map(c=><div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-xs"><span>{c.stem} · {new Date(c.verifiedAt).toLocaleString()}</span><button type="button" disabled={disabled||busy} onClick={()=>onSelectCopy({stem:c.stem,id:c.id})} className="rounded border bg-white p-2">Select for isolated test</button></div>)}</>}
  {busy&&<p role="status" className="text-xs">Checking or downloading encrypted backup. Keep the application open.</p>}
  {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}
  {result&&<div role="status" className="rounded border bg-white p-2 text-xs"><strong>Recovery copy checksums verified</strong><p className="break-all">{result.archive} · {(result.bytes/1048576).toFixed(2)} MB</p><details><summary className="cursor-pointer">Private download location</summary><p className="break-all">{result.folder}</p></details><p>{result.includesUploads?'Includes uploads':'Database only'} · Download only. Keep this decrypted copy private. See the test result below for restore status.</p>{canRestore&&<button type="button" disabled={disabled||busy} onClick={()=>onSelectCopy({stem:result.stem,id:result.id})} className="mt-2 rounded border px-3 py-2 font-semibold">Select for isolated test</button>}</div>}
 </section>;
}
