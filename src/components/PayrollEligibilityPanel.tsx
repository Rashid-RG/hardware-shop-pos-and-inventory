import {useWorkCopy} from './WorkRecovery';
import React,{useEffect,useRef,useState} from 'react';
import {reportDay} from '../utils/reporting';
type Props={shopId:string;authToken:string;owner:string;employees:{id:string;name:string}[]};
type Entry={id:string;employee_id:string;employee_name:string;effective_month:string;classification:'StandardCoveredEmployee'|'RequiresSpecialReview';authority_reference:string;evidence:string;submitted_by:string;decision:'Approved'|'Rejected'|null;reviewed_by:string|null;review_evidence:string|null};
type Request={kind:'prepare';body:{requestId:string;employeeId:string;effectiveMonth:string;classification:Entry['classification'];authorityReference:string;evidence:string}}|{kind:'review';id:string;body:{decision:'Approved'|'Rejected';evidence:string}};
const field='w-full rounded-lg border border-slate-300 p-2 text-sm';
const button='rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50';
export default function PayrollEligibilityPanel({shopId,authToken,owner,employees}:Props){
 const storageKey='ars:pending-payroll-eligibility:'+JSON.stringify([shopId,owner]);
 const headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'};
 const [rows,setRows]=useState<Entry[]|null>(null),[revision,setRevision]=useState(0),[search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[page,setPage]=useState(0);
 const [dialog,setDialog]=useState<'prepare'|Entry|null>(null),[employeeId,setEmployeeId]=useState(''),[month,setMonth]=useState(reportDay(new Date()).slice(0,7)),[classification,setClassification]=useState<Entry['classification']>('RequiresSpecialReview'),[authority,setAuthority]=useState(''),[evidence,setEvidence]=useState(''),[decision,setDecision]=useState<'Approved'|'Rejected'>('Rejected');
 const [ready,setReady]=useState(false),[pending,setPending]=useState<Request|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const finishPayrollEligibilityDraft=useWorkCopy('Payroll eligibility',!!dialog,{employeeId,month,classification,authority,evidence,dialogId:typeof dialog==='string'?dialog:dialog?.id},d=>{
    if(!ready||pending||!rows)return false;
    const choice=d.dialogId==='prepare'?'prepare':rows.find(x=>x.id===d.dialogId);if(!choice)return false;setDialog(choice);
    setEmployeeId(d.employeeId);setMonth(d.month);setClassification(d.classification);
    setAuthority(d.authority);setEvidence(d.evidence);
  },!!pending);

 const lock=useRef(false);
 useEffect(()=>{try{if(!owner)throw Error('Identity required.');const raw=localStorage.getItem(storageKey);if(raw){const p=JSON.parse(raw);if(!p||!p.body||!['prepare','review'].includes(p.kind))throw Error('Invalid saved request.');setPending(p);}setReady(true);}catch{setError('Saved eligibility request requires administrator assistance.');}},[storageKey]);
 useEffect(()=>{const c=new AbortController();setRows(null);setPage(0);fetch('/api/ars/payroll/eligibility',{headers,cache:'no-store',signal:c.signal}).then(async r=>{const d=await r.json();if(!r.ok||!Array.isArray(d))throw Error(d.error||'Eligibility register unavailable.');if(!c.signal.aborted)setRows(d);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[shopId,authToken,revision]);
 const send=async(p:Request)=>{
  if(!ready||lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');
  try{const r=await fetch('/api/ars/payroll/eligibility'+(p.kind==='review'?'/'+encodeURIComponent(p.id)+'/review':''),{method:'POST',headers,body:JSON.stringify(p.body)}),d=await r.json();
   if(!r.ok)throw Error(d.error||'Eligibility request not confirmed.');
   if(d.id!==(p.kind==='prepare'?p.body.requestId:p.id)||typeof d.replayed!=='boolean')throw Error('Eligibility response not verified.');
   if(localStorage.getItem(storageKey)!==JSON.stringify(p))throw Error('Saved request changed. Administrator review required.');
   localStorage.removeItem(storageKey);setPending(null);finishPayrollEligibilityDraft();setDialog(null);setNotice('Eligibility evidence recorded. Saving evidence creates no financial entry.');setRevision(v=>v+1);
  }catch(e){setError(e instanceof Error?e.message:'Eligibility request not confirmed.');}finally{lock.current=false;setBusy(false);}
 };
 const selfReview=dialog&&dialog!=='prepare'&&dialog.submitted_by.trim().toLowerCase()===owner.trim().toLowerCase();
 const submit=(e:React.FormEvent)=>{
  e.preventDefault();if(!dialog||!ready||pending||busy||lock.current||!evidence.trim())return;
  try{let p:Request;
   if(dialog==='prepare'){if(!employees.some(v=>v.id===employeeId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!authority.trim())throw Error('Employee, effective month and authority reference required.');p={kind:'prepare',body:{requestId:crypto.randomUUID(),employeeId,effectiveMonth:month,classification,authorityReference:authority.trim(),evidence:evidence.trim()}};}
   else{if(dialog.decision||selfReview&&decision==='Approved')return;p={kind:'review',id:dialog.id,body:{decision,evidence:evidence.trim()}};}
   if(!window.confirm('Save permanent eligibility evidence? This does not certify legal compliance or enable posting.'))return;
   if(localStorage.getItem(storageKey)!==null)throw Error('Another eligibility request is awaiting recovery.');
   localStorage.setItem(storageKey,JSON.stringify(p));setPending(p);void send(p);
  }catch(e){setError(e instanceof Error?e.message:'Invalid eligibility details.');}
 };
 const filtered=(rows||[]).filter(p=>p.employee_name.toLowerCase().includes(search.trim().toLowerCase())&&(filter==='all'||(p.decision||'Pending')===filter));
 return <section aria-label="Employee statutory eligibility" className="rounded-xl border bg-white p-3 space-y-3">
 <header className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-bold">Employee eligibility register</h3><p className="text-xs text-slate-500">Confidential · Effective-dated documentary records</p></div><button className={button} disabled={!ready||!!pending||busy||!rows} onClick={()=>{setDialog('prepare');setEmployeeId('');setMonth(reportDay(new Date()).slice(0,7));setClassification('RequiresSpecialReview');setAuthority('');setEvidence('');setError('');}}>Register eligibility</button></header>
 <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">Only independently approved standard eligibility can be used for provisional statutory calculation. Special cases require separate review. Saving evidence creates no financial entry.</p>
 {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}{notice&&<p role="status" className="text-xs text-emerald-700">{notice}</p>}
 {pending&&<div className="rounded border border-amber-300 p-2 text-xs">A saved request needs confirmation. <button className={button} disabled={busy} onClick={()=>void send(pending)}>Retry exact request</button></div>}
 <div className="grid sm:grid-cols-2 gap-2"><label className="text-xs">Employee search<input className={field} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label><label className="text-xs">Review status<select className={field} value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>{['all','Pending','Approved','Rejected'].map(v=><option key={v}>{v}</option>)}</select></label></div>
 {rows&&<><div className="grid grid-cols-3 gap-2">{[['Approved standard records',rows.filter(p=>p.decision==='Approved'&&p.classification==='StandardCoveredEmployee').length],['Pending records',rows.filter(p=>!p.decision).length],['Special review records',rows.filter(p=>p.classification==='RequiresSpecialReview'&&p.decision!=='Rejected').length]].map(([label,count])=><div key={String(label)} className="rounded border bg-slate-50 p-2"><p className="text-xs">{label}</p><strong>{count}</strong></div>)}</div>
 <div className="max-h-[48dvh] overflow-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead className="sticky top-0 bg-slate-100"><tr>{['Employee','Effective month','Classification','Review','Action'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{filtered.slice(page*15,page*15+15).map(p=><tr className="border-b" key={p.id}><td className="p-2">{p.employee_name}</td><td>{p.effective_month}</td><td>{p.classification==='StandardCoveredEmployee'?'Standard covered':'Special review'}</td><td>{p.decision||'Pending'}</td><td><button className={button} disabled={busy||!!pending} onClick={()=>{setDialog(p);setDecision('Rejected');setEvidence('');setError('');}}>{p.decision?'Details':'Review'}</button></td></tr>)}</tbody></table>{!filtered.length&&<p className="p-3 text-xs">No matching records.</p>}</div>
 <div className="flex gap-2 items-center text-xs"><span>{filtered.length} historical records</span><button className={button} disabled={!page} onClick={()=>setPage(v=>v-1)}>Previous</button><button className={button} disabled={(page+1)*15>=filtered.length} onClick={()=>setPage(v=>v+1)}>Next</button></div></>}
 {dialog&&<div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3"><form role="dialog" aria-modal="true" aria-label="Eligibility evidence" onSubmit={submit} className="w-full max-w-lg max-h-[85dvh] overflow-auto rounded-xl bg-white p-4 space-y-3"><h3 className="font-bold">{dialog==='prepare'?'Register eligibility':dialog.employee_name+' · '+dialog.effective_month}</h3>
 {dialog==='prepare'?<><label className="block text-xs">Employee<select required className={field} value={employeeId} onChange={e=>setEmployeeId(e.target.value)}><option value="">Choose employee</option>{employees.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label><label className="block text-xs">Effective month<input required type="month" className={field} value={month} onChange={e=>setMonth(e.target.value)}/></label><label className="block text-xs">Classification<select className={field} value={classification} onChange={e=>setClassification(e.target.value as Entry['classification'])}><option value="RequiresSpecialReview">Requires special review</option><option value="StandardCoveredEmployee">Standard covered employee</option></select></label><label className="block text-xs">Authority reference<input required className={field} maxLength={500} value={authority} onChange={e=>setAuthority(e.target.value)}/></label></>:<><p className="text-sm">{dialog.classification==='StandardCoveredEmployee'?'Standard covered employee':'Requires special review'}</p><p className="text-xs">Authority: {dialog.authority_reference}</p><p className="text-xs">Submitted by {dialog.submitted_by}: {dialog.evidence}</p>{dialog.decision?<p className="text-sm">{dialog.decision} by {dialog.reviewed_by}: {dialog.review_evidence}</p>:<><label className="block text-xs">Decision<select className={field} value={decision} onChange={e=>setDecision(e.target.value as 'Approved'|'Rejected')}><option disabled={!!selfReview}>Approved</option><option>Rejected</option></select></label>{selfReview&&<p className="text-xs text-amber-800">Another authorized administrator must approve this record.</p>}</>}</>}
 {(dialog==='prepare'||!dialog.decision)&&<label className="block text-xs">Supporting evidence<textarea required className={field} rows={3} maxLength={500} value={evidence} disabled={busy||!!pending} onChange={e=>setEvidence(e.target.value)}/></label>}
 {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={()=>setDialog(null)}>Close</button>{(dialog==='prepare'||!dialog.decision)&&<button type="submit" className={button} disabled={!ready||busy||!!pending||!evidence.trim()||!!selfReview&&decision==='Approved'}>Save evidence</button>}</div></form></div>}
 </section>;
}
