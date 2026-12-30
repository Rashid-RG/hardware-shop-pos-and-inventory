import {PayrollAction} from './PayrollPosting';
import {useWorkCopy} from './WorkRecovery';
import React,{useEffect,useRef,useState} from 'react';
import {reportDay} from '../utils/reporting';
type Props={shopId:string;authToken:string;owner:string;employees:{id:string;name:string;salary:number}[]};
type Advance={id:string;employee_id:string;employee_name:string;amount:string;requested_date:string;evidence:string;submitted_by:string;decision:'Approved'|'Rejected'|null;review_evidence:string|null;reviewed_by:string|null};
type Balance={id:string;request_id:string;employee_id:string;employee_name:string;posting_date:string;issued:string;recovered:string;outstanding:string;direct_repayments:string;payroll_recoveries:string};
type Request={kind:'prepare';body:{requestId:string;employeeId:string;amount:string;requestedDate:string;evidence:string}}|{kind:'review';id:string;body:{decision:'Approved'|'Rejected';evidence:string}};
const button='rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50';
const field='w-full rounded-lg border border-slate-300 p-2 text-sm';
const money=(v:number|string)=>Number(v).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
const own=(a:string,b:string)=>a.trim().toLowerCase()===b.trim().toLowerCase();
export default function EmployeeAdvancePanel({shopId,authToken,owner,employees}:Props){
 const today=reportDay(new Date()),key='ars:pending-employee-advance:'+JSON.stringify([shopId,owner]);
 const [data,setData]=useState<{requests:Advance[];balances:Balance[]}|null>(null),[version,setVersion]=useState(0),[tab,setTab]=useState<'requests'|'balances'>('requests'),[search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[page,setPage]=useState(0);
 const [dialog,setDialog]=useState<'new'|Advance|null>(null),[employeeId,setEmployeeId]=useState(''),[amount,setAmount]=useState(''),[date,setDate]=useState(today),[evidence,setEvidence]=useState(''),[decision,setDecision]=useState<'Approved'|'Rejected'>('Approved');
 const [ready,setReady]=useState(false),[pending,setPending]=useState<Request|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const finishEmployeeAdvanceDraft=useWorkCopy('Employee advance',!!dialog,{employeeId,amount,date,evidence,dialogId:typeof dialog==='string'?dialog:dialog?.id},d=>{
    if(!ready||pending||!data)return false;
    const choice=d.dialogId==='new'?'new':data.requests.find(x=>x.id===d.dialogId);if(!choice)return false;setDialog(choice);
    setEmployeeId(d.employeeId);setAmount(d.amount);setDate(d.date);
    setEvidence(d.evidence);
  },!!pending);

 const lock=useRef(false),headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'};
 const base='/api/ars/payroll/advances';
 useEffect(()=>{try{if(!owner)throw Error('Identity required.');const raw=localStorage.getItem(key);if(raw){const p=JSON.parse(raw);if(!p?.body||!['prepare','review'].includes(p.kind))throw Error('Invalid saved request.');setPending(p);}setReady(true);}catch{setError('Saved advance request requires administrator assistance.');}},[key]);
 useEffect(()=>{const c=new AbortController();setData(null);setPage(0);Promise.all(['','/balances'].map(async suffix=>{const r=await fetch(base+suffix,{headers,cache:'no-store',signal:c.signal});const d=await r.json();if(!r.ok||!Array.isArray(d))throw Error(d.error||'Advance register could not be verified.');return d;})).then(([requests,balances])=>{if(!c.signal.aborted)setData({requests,balances});}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[shopId,authToken,version]);
 const send=async(p:Request)=>{
  if(lock.current||!ready)return;lock.current=true;setBusy(true);setError('');setNotice('');
  try{const r=await fetch(base+(p.kind==='review'?'/'+encodeURIComponent(p.id)+'/review':''),{method:'POST',headers,body:JSON.stringify(p.body)}),d=await r.json();
   if(!r.ok)throw Error(d.error||'Request not confirmed.');
   if(d.id!==(p.kind==='prepare'?p.body.requestId:p.id)||typeof d.replayed!=='boolean'||localStorage.getItem(key)!==JSON.stringify(p))throw Error('Advance response requires reconciliation.');
   localStorage.removeItem(key);setPending(null);finishEmployeeAdvanceDraft();setDialog(null);setNotice('Advance evidence saved. No money was moved.');setVersion(v=>v+1);
  }catch(e){setError(e instanceof Error?e.message:'Request not confirmed.');}finally{lock.current=false;setBusy(false);}
 };
 const submit=(e:React.FormEvent)=>{
  e.preventDefault();if(!ready||pending||busy||lock.current||!dialog||!evidence.trim())return;
  let p:Request;
  if(dialog==='new'){
   if(!employees.some(e=>e.id===employeeId)||!/^\d{1,12}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0||date>today)return;
   p={kind:'prepare',body:{requestId:crypto.randomUUID(),employeeId,amount,requestedDate:date,evidence:evidence.trim()}};
  }else{if(dialog.decision||(decision==='Approved'&&own(dialog.submitted_by,owner)))return;p={kind:'review',id:dialog.id,body:{decision,evidence:evidence.trim()}};}
  if(!window.confirm('Save permanent advance evidence? No cash or bank transaction will be created.'))return;
  try{if(localStorage.getItem(key)!==null)throw Error('Another advance request needs confirmation.');localStorage.setItem(key,JSON.stringify(p));}catch(e){setError(e instanceof Error?e.message:'Cannot save request.');return;}
  setPending(p);void send(p);
 };
 const requests=data?.requests||[],balances=data?.balances||[],matches=(name:string)=>name.toLowerCase().includes(search.trim().toLowerCase());
 const status=(a:Advance)=>balances.some(b=>b.request_id===a.id)?'Disbursed':a.decision||'Pending';
 const filtered=requests.filter(a=>matches(a.employee_name)&&(filter==='all'||status(a)===filter));
 const filteredBalances=balances.filter(b=>matches(b.employee_name)&&(filter==='all'||(Number(b.outstanding)>0?'Outstanding':'Settled')===filter));
 const count=tab==='requests'?filtered.length:filteredBalances.length;
 const total=(k:'issued'|'recovered'|'outstanding')=>balances.reduce((n,b)=>n+Number(b[k]),0);
 return <section className="rounded-xl border bg-white p-3 space-y-3" aria-label="Salary advances">
  <header className="flex flex-wrap justify-between items-center gap-2"><div><h3 className="font-bold">Salary advances</h3><p className="text-xs text-slate-500">Employee receivables · confidential</p></div><button className={button+' bg-slate-900 text-white'} disabled={!ready||!data||busy||!!pending} onClick={()=>{setDialog('new');setEmployeeId('');setAmount('');setDate(today);setEvidence('');setError('');}}>New advance request</button></header>
  <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Issue approved requests here. Record direct repayments under Balances.</p>
  {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}{notice&&<p role="status" className="text-xs text-emerald-700">{notice}</p>}
  {pending&&<div className="rounded border border-amber-300 p-2 text-xs">Saved request needs confirmation. <button className={button} disabled={busy} onClick={()=>void send(pending)}>Retry exact request</button> <button className={button} disabled={busy} onClick={()=>setVersion(v=>v+1)}>Refresh</button></div>}
  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">{[['Pending requests',String(requests.filter(a=>!a.decision).length)],['Disbursed','Rs. '+money(total('issued'))],['Recovered','Rs. '+money(total('recovered'))],['Outstanding','Rs. '+money(total('outstanding'))]].map(([l,v])=><div key={l} className="rounded-lg border bg-slate-50 p-2"><p className="text-xs text-slate-500">{l}</p><strong className="text-sm">{data?v:'—'}</strong></div>)}</div>
  <div className="flex flex-wrap gap-2 items-end"><nav className="flex gap-1" aria-label="Advance views">{(['requests','balances'] as const).map(t=><button key={t} className={button+(tab===t?' bg-slate-900 text-white':'')} aria-pressed={tab===t} onClick={()=>{setTab(t);setFilter('all');setPage(0);}}>{t==='requests'?'Requests':'Balances'}</button>)}</nav><label className="flex-1 min-w-[140px] text-xs">Employee search<input className={field} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label><label className="text-xs">Status<select className={field} value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>{(tab==='requests'?['all','Pending','Approved','Rejected','Disbursed']:['all','Outstanding','Settled']).map(v=><option key={v}>{v}</option>)}</select></label><button className={button} disabled={busy} onClick={()=>setVersion(v=>v+1)}>Refresh</button></div>
  {!data?<p className="text-xs text-slate-500">Advance records not yet confirmed.</p>:<><div className="max-h-[46dvh] overflow-auto"><table className="w-full min-w-[600px] text-left text-xs"><thead className="sticky top-0 bg-slate-100"><tr>{(tab==='requests'?['Employee','Requested date','Amount (LKR)','Status','Action']:['Employee','Issued date','Issued','Direct repaid','Payroll recovered','Outstanding']).map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{tab==='requests'?filtered.slice(page*15,page*15+15).map(a=><tr key={a.id} className="border-b"><td className="p-2">{a.employee_name}</td><td>{a.requested_date}</td><td>{money(a.amount)}</td><td>{status(a)}</td><td><button className={button} disabled={busy||!!pending} onClick={()=>{setDialog(a);setEvidence('');setDecision(own(a.submitted_by,owner)?'Rejected':'Approved');setError('');}}>{a.decision?'Details':'Review'}</button> {status(a)==='Approved'&&<PayrollAction kind="issue" disabled={busy||!!pending} source={a.id} balance={a.amount} label={a.employee_name+' · '+a.requested_date} onPosted={()=>setVersion(v=>v+1)}/>}</td></tr>):filteredBalances.slice(page*15,page*15+15).map(b=><tr key={b.id} className="border-b"><td className="p-2">{b.employee_name}</td><td>{b.posting_date}</td><td>{money(b.issued)}</td><td>{money(b.direct_repayments)}</td><td>{money(b.payroll_recoveries)}</td><td className="font-semibold">{money(b.outstanding)} {Number(b.outstanding)>0&&<PayrollAction kind="repay" disabled={busy||!!pending} source={b.id} balance={b.outstanding} label={b.employee_name+' · '+b.posting_date} onPosted={()=>setVersion(v=>v+1)}/>}</td></tr>)}</tbody></table>{!count&&<p className="p-3 text-xs">No matching records.</p>}</div><div className="flex items-center gap-2 text-xs"><span>{count} records</span><button className={button} disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><button className={button} disabled={(page+1)*15>=count} onClick={()=>setPage(p=>p+1)}>Next</button></div></>}
  {dialog&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"><form onSubmit={submit} role="dialog" aria-modal="true" aria-label="Advance evidence" className="w-full max-w-lg max-h-[85dvh] overflow-auto rounded-xl bg-white p-4 space-y-3"><h3 className="font-bold">{dialog==='new'?'New advance request':dialog.employee_name+' · Rs. '+money(dialog.amount)}</h3>
  {dialog==='new'?<><label className="block text-xs">Employee<select required className={field} value={employeeId} onChange={e=>setEmployeeId(e.target.value)}><option value="">Choose employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label><div className="grid grid-cols-2 gap-2"><label className="text-xs">Amount (LKR)<input required type="number" min="0.01" step="0.01" className={field} value={amount} onChange={e=>setAmount(e.target.value)}/></label><label className="text-xs">Request date<input required type="date" max={today} className={field} value={date} onChange={e=>setDate(e.target.value)}/></label></div></>:<><p className="text-xs">Requested {dialog.requested_date} by {dialog.submitted_by}: {dialog.evidence}</p>{dialog.decision?<p className="text-sm">{dialog.decision} by {dialog.reviewed_by}: {dialog.review_evidence}</p>:<label className="block text-xs">Decision<select className={field} value={decision} onChange={e=>setDecision(e.target.value as 'Approved'|'Rejected')}><option disabled={own(dialog.submitted_by,owner)}>Approved</option><option>Rejected</option></select></label>}</>}
  {(dialog==='new'||!dialog.decision)&&<label className="block text-xs">Supporting evidence<textarea required maxLength={500} rows={3} className={field} value={evidence} disabled={busy||!!pending} onChange={e=>setEvidence(e.target.value)}/></label>}
  {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={()=>setDialog(null)}>Close</button>{(dialog==='new'||!dialog.decision)&&<button type="submit" className={button} disabled={!ready||busy||!!pending||!evidence.trim()}>Save evidence</button>}</div></form></div>}
 </section>;
}
