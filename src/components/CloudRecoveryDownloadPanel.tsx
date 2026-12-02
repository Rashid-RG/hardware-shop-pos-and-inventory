import React,{useState,useRef} from 'react';
type Result={archive:string;folder:string;verifiedAt:string;bytes:number;includesUploads:boolean;restored:false};
export function CloudRecoveryDownloadPanel({authToken,disabled}:{authToken:string;disabled:boolean}){
 const [sets,setSets]=useState<string[]>([]),[selected,setSelected]=useState(''),[result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const locked=useRef(false);
 async function run(download:boolean){
  if(locked.current||disabled||(download&&!sets.includes(selected)))return;
  locked.current=true;setBusy(true);setError('');
  if(download)setResult(null);
  else{setSelected('');setSets([]);}
  try{
   const r=await fetch('/api/backup/'+(download?'cloud-recovery-download':'cloud-recovery-sets'),{method:download?'POST':'GET',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},cache:'no-store',...(download?{body:JSON.stringify({stem:selected,confirmation:'DOWNLOAD VERIFIED COPY'})}:{})});
   const data=await r.json();if(!r.ok)throw Error(data.error||'Cloud recovery unavailable.');
   if(download){if(!data.success||data.restored!==false||typeof data.folder!=='string')throw Error('Download result unavailable.');setResult(data);}
   else{if(!Array.isArray(data.sets)||data.sets.some((s:unknown)=>typeof s!=='string'))throw Error('Invalid backup list.');setSets(data.sets);if(!data.sets.length)setError('No managed encrypted backup sets found.');}
  }catch(e){setError(e instanceof Error?e.message:'Cloud recovery unavailable.');}
  finally{locked.current=false;setBusy(false);}
 }
 return <section className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
  <h4 className="font-semibold text-sm">Download from Google Drive</h4><p className="text-xs">Retrieve and verify a separate local recovery copy. This does not restore the database or replace any local backup.</p>
  <button type="button" disabled={disabled||busy} onClick={()=>void run(false)} className="rounded border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-40">Find encrypted backups</button>
  {!!sets.length&&<><label className="block text-xs">Backup set<select value={selected} disabled={busy||disabled} onChange={e=>setSelected(e.target.value)} className="block w-full rounded border p-2"><option value="">Select backup</option>{sets.map(s=><option key={s}>{s}</option>)}</select></label><button type="button" disabled={disabled||busy||!selected} onClick={()=>void run(true)} className="rounded bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">Download and verify copy</button></>}
  {busy&&<p role="status" className="text-xs">Checking or downloading encrypted backup. Keep the application open.</p>}
  {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}
  {result&&<div role="status" className="rounded border bg-white p-2 text-xs"><strong>Recovery copy checksums verified</strong><p>{result.archive} · {(result.bytes/1048576).toFixed(2)} MB</p><p className="break-all">{result.folder}</p><p>{result.includesUploads?'Includes uploads':'Database only'} · No database restore performed. Keep this decrypted copy private. A separate isolated restore test is still required.</p></div>}
 </section>;
}
