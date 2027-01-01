import {useTask,useListState} from './WorkflowLinks';
import {PostingScope,PayrollAction} from './PayrollPosting';
import {useResumeSection} from './WorkspaceResume';
import {useWorkCopy} from './WorkRecovery';
import PayrollAccountingOverview from './PayrollAccountingOverview';
import StatutoryControlPanel from './StatutoryControlPanel';
import SalaryPayablePanel from './SalaryPayablePanel';
import EmployeeAdvanceReconciliationPanel from './EmployeeAdvanceReconciliationPanel';
import PayrollReconciliationPanel from './PayrollReconciliationPanel';
import MonthlyPayrollReportPanel from './MonthlyPayrollReportPanel';
import React,{useEffect,useRef,useState} from 'react';
import {reportDay} from '../utils/reporting';
import PayrollPolicyPanel from './PayrollPolicyPanel';
import PayrollEligibilityPanel from './PayrollEligibilityPanel';
import EmployeeAdvancePanel from './EmployeeAdvancePanel';
import SalaryPaymentPanel from './SalaryPaymentPanel';
import StatutorySettlementPanel from './StatutorySettlementPanel';
type Props={shopId:string;authToken:string;owner:string;employees:{id:string;name:string;salary:number}[];key?:string};
type Calculation={baseSalary:string;earnings:{id:string;kind:'Overtime'|'Bonus'|'Allowance';amount:string;evidence:string}[];deductions:{id:string;kind:'UnpaidLeave'|'Other'|'AdvanceRecovery';amount:string;evidence:string}[];contributions:never[];policyReference:string};
type AdvanceBalance={id:string;employee_id:string;posting_date:string;outstanding:string};
type Preview={grossSalary:string;totalDeductions:string;netSalary:string;employerCost:string;contributions?:{id:string;basis:string;amount:string}[]};
type Statutory={policyId:string;eligibilityId:string;eligibilityEvidence:string;sourceInputs:Calculation;expectedResults:Preview};
type Proposal={statutory_policy_id?:string|null;statutory_eligibility_id?:string|null;statutory_binding_hash?:string|null;calculation_results?:Preview|null;gross_salary?:string|null;net_salary?:string|null;total_deductions?:string|null;employer_cost?:string|null;calculation_inputs?:Calculation|null;id:string;employee_id:string;employee_name:string;period_key:string;base_salary:string;posting_date:string;evidence:string;submitted_by:string;decision:'Approved'|'Rejected'|null;review_evidence:string|null;reviewed_by:string|null;accrual_id:string|null};
type Request={kind:'prepare';body:{requestId:string;employeeId:string;period:string;expectedBaseSalary:string;postingDate:string;evidence:string;calculation?:Calculation;statutory?:Statutory}}|{kind:'review';id:string;body:{decision:'Approved'|'Rejected';evidence:string}};
const field='w-full rounded-lg border border-slate-300 p-2 text-sm';
const button='rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50';
const money=(v:number|string)=>Number(v).toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
export default function PayrollPreparationPanel(props:Props){
 return <PayrollSections key={JSON.stringify([props.shopId,props.owner,props.authToken])} {...props}/>;
}
function PayrollSections(props:Props){
 const [section,setSection]=useListState<'monthly'|'policies'|'eligibility'|'advances'|'payments'|'statutory'|'reports'|'reconciliation'|'advanceReconciliation'|'salaryPayable'|'accountingOverview'|'statutoryControls'>('PayrollPreparationPanel/section','monthly');
 useResumeSection(section,['monthly','policies','eligibility','advances','payments','statutory','reports','reconciliation','advanceReconciliation','salaryPayable','accountingOverview','statutoryControls'] as const,setSection);
 const request=useTask();
 React.useEffect(()=>{
  const target=request?.task;
  if(target==='monthly'||target==='eligibility'||target==='payments'||target==='statutory'||target==='reports')setSection(target);
 },[request]);
 return <PostingScope shopId={props.shopId} authToken={props.authToken}><div className="space-y-3">
  <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
    <strong>Monthly checklist</strong> · Check eligibility, prepare and approve payroll, then record salary payments and reconcile balances.
  </p>
  <nav aria-label="Payroll sections"  className="flex flex-wrap gap-2 rounded-xl border bg-white p-2">
   <button type="button" aria-pressed={section==='monthly'} className={'ars-pay-shortcut '+button+' '+(section==='monthly'?'bg-slate-900 text-white':'bg-white text-slate-700')} onClick={()=>setSection('monthly')}>Monthly payroll</button>
   <button type="button" aria-pressed={section==='advances'} className={'ars-pay-shortcut '+button+' '+(section==='advances'?'bg-slate-900 text-white':'bg-white text-slate-700')} onClick={()=>setSection('advances')}>Salary advances</button>
   <button type="button" aria-pressed={section==='payments'} className={'ars-pay-shortcut '+button+' '+(section==='payments'?'bg-slate-900 text-white':'bg-white text-slate-700')} onClick={()=>setSection('payments')}>Salary payments</button>
   <button type="button" aria-pressed={section==='reports'} className={'ars-pay-shortcut '+button+' '+(section==='reports'?'bg-slate-900 text-white':'bg-white text-slate-700')} onClick={()=>setSection('reports')}>Payroll reports</button>
   <label className="ml-auto flex min-w-0 items-center gap-2 text-xs font-semibold">All sections
    <select className="min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-sm" value={section} onChange={event=>setSection(event.target.value as typeof section)}>
     <option value="monthly">Monthly payroll</option>
     <option value="policies">Statutory policies</option>
     <option value="eligibility">Employee eligibility</option>
     <option value="advances">Salary advances</option>
     <option value="payments">Salary payments</option>
     <option value="statutory">EPF / ETF settlements</option>
     <option value="reports">Payroll reports</option>
     <option value="reconciliation">Reconciliation</option>
     <option value="advanceReconciliation">Advance reconciliation</option>
     <option value="salaryPayable">Salary payable control</option>
     <option value="accountingOverview">Accounting overview</option>
     {section==='statutoryControls'&&<option value="statutoryControls">Statutory controls</option>}
    </select>
   </label>
  </nav>
  {section==='accountingOverview'?<PayrollAccountingOverview shopId={props.shopId} authToken={props.authToken} onOpen={id=>setSection(id==='salary'?'salaryPayable':id==='advances'?'advanceReconciliation':'statutoryControls')}/>:section==='statutoryControls'?<StatutoryControlPanel shopId={props.shopId} authToken={props.authToken}/>:section==='salaryPayable'?<SalaryPayablePanel shopId={props.shopId} authToken={props.authToken}/>:section==='advanceReconciliation'?<EmployeeAdvanceReconciliationPanel shopId={props.shopId} authToken={props.authToken}/>:section==='reconciliation'?<PayrollReconciliationPanel shopId={props.shopId} authToken={props.authToken}/>:section==='reports'?<MonthlyPayrollReportPanel shopId={props.shopId} authToken={props.authToken}/>:section==='monthly'?<PayrollWorkspace {...props}/>:section==='policies'?<PayrollPolicyPanel shopId={props.shopId} authToken={props.authToken} owner={props.owner}/>:section==='eligibility'?<PayrollEligibilityPanel {...props}/>:section==='advances'?<EmployeeAdvancePanel {...props}/>:section==='payments'?<SalaryPaymentPanel shopId={props.shopId} authToken={props.authToken}/>:<StatutorySettlementPanel shopId={props.shopId} authToken={props.authToken}/>}
 </div></PostingScope>;
}
function PayrollWorkspace({shopId,authToken,owner,employees}:Props){
 const today=reportDay(new Date()),storageKey='ars:pending-payroll:'+JSON.stringify([shopId,owner]);
 const [period,setPeriod]=useState(today.slice(0,7)),[rows,setRows]=useState<Proposal[]|null>(null),[revision,setRevision]=useState(0),[search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[page,setPage]=useState(0);
 const [dialog,setDialog]=useState<'prepare'|Proposal|null>(null),[employeeId,setEmployeeId]=useState(''),[date,setDate]=useState(today),[evidence,setEvidence]=useState(''),[decision,setDecision]=useState<'Approved'|'Rejected'>('Approved');
 const [pending,setPending]=useState<Request|null>(null),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [advanced,setAdvanced]=useState(false),[amounts,setAmounts]=useState<Record<string,string>>({}),[policy,setPolicy]=useState(''),[preview,setPreview]=useState<{key:string;result:Preview;policyId?:string;eligibilityId?:string}|null>(null);
 const [statutory,setStatutory]=useState(false),[eligibility,setEligibility]=useState('');
 const [advances,setAdvances]=useState<AdvanceBalance[]|null>(null),[recoveries,setRecoveries]=useState<Record<string,string>>({}),[advanceError,setAdvanceError]=useState('');
  const finishPayrollDraft=useWorkCopy('Payroll',!!dialog,{period,employeeId,date,evidence,amounts,policy,recoveries,dialogId:typeof dialog==='string'?dialog:dialog?.id},d=>{
    if(!ready||pending||!rows)return false;
    const choice=d.dialogId==='prepare'?'prepare':rows.find(x=>x.id===d.dialogId);if(!choice)return false;setDialog(choice);
    setPeriod(d.period);setEmployeeId(d.employeeId);setDate(d.date);
    setEvidence(d.evidence);setAmounts(d.amounts);setPolicy(d.policy);
    setRecoveries(d.recoveries);
  },!!pending);

 const lock=useRef(false);
 const headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'};
 useEffect(()=>{try{if(!owner)throw Error('Identity required.');const raw=localStorage.getItem(storageKey);if(raw){const p=JSON.parse(raw);if(!p||!p.body||!['prepare','review'].includes(p.kind))throw Error('Invalid saved request.');setPending(p);}setReady(true);}catch{setError('Saved payroll request requires administrator assistance.');}},[storageKey]);
 useEffect(()=>{const c=new AbortController();setRows(null);setPage(0);
 fetch('/api/ars/payroll/proposals?'+new URLSearchParams({period}),{headers,cache:'no-store',signal:c.signal}).then(async r=>{const d=await r.json();if(!r.ok||!Array.isArray(d)||d.some(p=>p.period_key!==period))throw Error(d.error||'Payroll list could not be verified.');if(!c.signal.aborted)setRows(d);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[period,revision,authToken,shopId]);
 useEffect(()=>{setAdvances(null);setRecoveries({});setAdvanceError('');if(dialog!=='prepare'||!advanced||!employeeId)return;const c=new AbortController();fetch('/api/ars/payroll/advances/balances?'+new URLSearchParams({employeeId}),{headers,cache:'no-store',signal:c.signal}).then(async r=>{const d=await r.json();if(!r.ok||!Array.isArray(d)||d.some(b=>b.employee_id!==employeeId||typeof b.id!=='string'||typeof b.outstanding!=='string'||!Number.isFinite(Number(b.outstanding))))throw Error(d.error||'Advance balances could not be verified.');if(!c.signal.aborted)setAdvances(d);}).catch(e=>{if(!c.signal.aborted)setAdvanceError(e.message);});return()=>c.abort();},[dialog,advanced,employeeId,shopId,authToken]);
 const availableAdvances=(advances||[]).filter(a=>a.employee_id===employeeId&&a.posting_date<=date&&Number(a.outstanding)>0);
 const selectedRecoveries=Object.entries<string>(recoveries).filter(([,v])=>v!==''&&Number(v)!==0);
 const recoveryValid=selectedRecoveries.every(([id,v])=>/^\d{1,12}(\.\d{1,2})?$/.test(v)&&Number(v)>0&&availableAdvances.some(a=>a.id===id&&Number(v)<=Number(a.outstanding)));
 const employee=employees.find(e=>e.id===employeeId);
 const componentKinds=['Overtime','Bonus','Allowance','UnpaidLeave','Other'] as const;
 const calculation:Calculation={baseSalary:employee?.salary.toFixed(2)||'0.00',earnings:componentKinds.slice(0,3).filter(k=>amounts[k]&&Number(amounts[k])!==0).map(k=>({id:k,kind:k as 'Overtime'|'Bonus'|'Allowance',amount:amounts[k],evidence:evidence.trim()})),deductions:[...componentKinds.slice(3).filter(k=>amounts[k]&&Number(amounts[k])!==0).map(k=>({id:k,kind:k as 'UnpaidLeave'|'Other',amount:amounts[k],evidence:evidence.trim()})),...selectedRecoveries.map(([id,amount])=>({id:'advance:'+id,kind:'AdvanceRecovery' as const,amount,evidence:evidence.trim()}))],contributions:[],policyReference:policy.trim()};
 const requestBody=statutory?{employeeId,period,calculation,eligibilityEvidence:eligibility.trim()}:calculation;
 const calculationKey=JSON.stringify([employeeId,period,date,statutory,requestBody]),previewValid=preview?.key===calculationKey;
 const calculate=async()=>{
  if(lock.current||!employee||!recoveryValid||!policy.trim()||!evidence.trim()||(statutory&&!eligibility.trim()))return;
  lock.current=true;setBusy(true);setError('');setPreview(null);
  try{const r=await fetch(statutory?'/api/ars/payroll/calculate-statutory':'/api/ars/payroll/calculate',{method:'POST',headers,body:JSON.stringify(requestBody)}),d=await r.json();if(!r.ok||!d.calculation||d.postingEnabled!==false)throw Error(d.error||'Calculation not verified.');if(statutory&&(d.employeeId!==employeeId||d.period!==period||typeof d.policyId!=='string'||!d.policyId||typeof d.eligibilityId!=='string'||!d.eligibilityId||d.statutoryVerified!==false||!Array.isArray(d.calculation.contributions)||d.calculation.contributions.length!==3))throw Error('Statutory preview bindings not verified.');setPreview({key:calculationKey,result:d.calculation,policyId:d.policyId,eligibilityId:d.eligibilityId});}
  catch(e){setError(e instanceof Error?e.message:'Calculation failed.');}finally{lock.current=false;setBusy(false);}
 };
 const send=async(p:Request)=>{
  if(lock.current||!ready)return;lock.current=true;setBusy(true);setError('');setNotice('');
  try{
   const route='/api/ars/payroll/proposals'+(p.kind==='review'?'/'+encodeURIComponent(p.id)+'/review':'');
   const r=await fetch(route,{method:'POST',headers,body:JSON.stringify(p.body)}),d=await r.json();
   if(!r.ok)throw Error(d.error||'Payroll request not confirmed.');
   if(d.id!==(p.kind==='prepare'?p.body.requestId:p.id)||typeof d.replayed!=='boolean')throw Error('Payroll response not verified.');
   if(localStorage.getItem(storageKey)!==JSON.stringify(p))throw Error('Saved request changed. Administrator review required.');
   localStorage.removeItem(storageKey);setPending(null);finishPayrollDraft();setDialog(null);setNotice('Payroll evidence saved. No salary payment or journal was created.');setRevision(v=>v+1);
  }catch(e){setError(e instanceof Error?e.message:'Payroll request not confirmed.');}finally{lock.current=false;setBusy(false);}
 };
 const submit=(e:React.FormEvent)=>{
  e.preventDefault();if(!ready||pending||busy||lock.current||!dialog||!evidence.trim())return;
  let p:Request;
  if(dialog==='prepare'){
   if(!employee||!Number.isFinite(employee.salary)||employee.salary<=0||date.slice(0,7)!==period||date>today)return;
   if(statutory&&(!previewValid||!preview?.policyId||!preview.eligibilityId)){setError('Calculate and review the statutory payroll before saving.');return;}
   if(advanced&&(!previewValid||!recoveryValid)){setError('Calculate and review the current payroll before saving.');return;}
   p={kind:'prepare',body:{requestId:crypto.randomUUID(),employeeId,period,expectedBaseSalary:employee.salary.toFixed(2),postingDate:date,evidence:evidence.trim(),...(statutory&&preview?.policyId&&preview.eligibilityId?{statutory:{policyId:preview.policyId,eligibilityId:preview.eligibilityId,eligibilityEvidence:eligibility.trim(),sourceInputs:calculation,expectedResults:preview.result}}:advanced?{calculation}:{})}};
  }else{if(dialog.statutory_policy_id&&decision==='Approved'&&dialog.submitted_by.trim().toLowerCase()===owner.trim().toLowerCase()){setError('Independent statutory payroll reviewer required.');return;}p={kind:'review',id:dialog.id,body:{decision,evidence:evidence.trim()}};}
  if(!window.confirm('Save permanent payroll evidence? This does not create a financial posting.'))return;
  try{if(localStorage.getItem(storageKey)!==null)throw Error('Another payroll request is awaiting recovery.');localStorage.setItem(storageKey,JSON.stringify(p));}catch(e){setError(e instanceof Error?e.message:'Cannot save request.');return;}
  setPending(p);void send(p);
 };
 const filtered=(rows||[]).filter(p=>p.employee_name.toLowerCase().includes(search.trim().toLowerCase())&&(filter==='all'||(p.decision||'Pending')===filter));
 const validPeriod=/^\d{4}-(0[1-9]|1[0-2])$/.test(period)&&period<=today.slice(0,7);
 const totals=(status:string)=>(rows||[]).filter(p=>(p.decision||'Pending')===status).reduce((n,p)=>n+Number(p.net_salary??p.base_salary),0);
 return <section aria-label="Payroll preparation and approvals" className="rounded-xl border bg-white p-3 space-y-3">
  <header className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-bold">Monthly payroll</h3><p className="text-xs text-slate-500">Confidential · Payroll preparation, review and posting</p></div><button className={button} disabled={!ready||!!pending||busy||!validPeriod||!rows} onClick={()=>{setDialog('prepare');setAdvanced(false);setStatutory(false);setEligibility('');setAmounts({});setPolicy('');setPreview(null);setEmployeeId('');setDate(period===today.slice(0,7)?today:period+'-01');setEvidence('');}}>Prepare payroll</button></header>
  <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Only independently approved payroll with verified policy and eligibility inputs can post. Base-only proposals remain for review.</p>
  {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}{notice&&<p role="status" className="text-xs text-emerald-700">{notice}</p>}
  {pending&&<div className="rounded border border-amber-300 p-2 text-xs">A saved payroll request needs confirmation. <button className={button} disabled={busy} onClick={()=>void send(pending)}>Retry exact request</button><button className={button} disabled={busy} onClick={()=>setRevision(v=>v+1)}>Refresh records</button></div>}
  <div className="grid gap-2 sm:grid-cols-3"><label className="text-xs font-semibold">Month<input type="month" className={field} value={period} max={today.slice(0,7)} disabled={busy||!!dialog} onChange={e=>{setPeriod(e.target.value);setRows(null);}}/></label><label className="text-xs font-semibold">Employee search<input className={field} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label><label className="text-xs font-semibold">Status<select className={field} value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>{['all','Pending','Approved','Rejected'].map(v=><option key={v}>{v}</option>)}</select></label></div>
  {rows&&<><div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{[['Proposals',String(rows.length)],['Pending review','Rs. '+money(totals('Pending'))],['Approved','Rs. '+money(totals('Approved'))],['Rejected records',String(rows.filter(p=>p.decision==='Rejected').length)]].map(([label,value])=><div key={label} className="rounded border bg-slate-50 p-2"><p className="text-xs text-slate-500">{label}</p><strong className="text-sm">{value}</strong></div>)}</div>
  <div className="max-h-[48dvh] overflow-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead className="sticky top-0 bg-slate-100"><tr>{['Employee','Proposed net / base (LKR)','Posting date','Status','Action'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{filtered.slice(page*20,page*20+20).map(p=><tr key={p.id} className="border-b"><td className="p-2">{p.employee_name}</td><td>{money(p.net_salary??p.base_salary)}<span className="block text-[10px] text-slate-500">{p.accrual_id?'Posted':p.net_salary!=null?'Detailed · provisional':'Base only'}</span></td><td>{p.posting_date}</td><td>{p.decision||'Pending'}{p.accrual_id?' · Accrued':''}</td><td><button className={button} disabled={busy||!!pending} onClick={()=>{setDialog(p);setDecision(p.statutory_policy_id&&p.submitted_by.trim().toLowerCase()===owner.trim().toLowerCase()?'Rejected':'Approved');setEvidence('');}}>{p.decision?'Details':'Review'}</button> {p.decision==='Approved'&&!p.accrual_id&&p.statutory_binding_hash&&p.net_salary&&<PayrollAction kind="accrue" source={p.id} label={p.employee_name+' · '+p.posting_date} balance={p.net_salary} disabled={busy||!!pending} onPosted={()=>setRevision(v=>v+1)}/>}</td></tr>)}</tbody></table>{!filtered.length&&<p className="p-3 text-xs">No matching proposals.</p>}</div>
  <div className="flex gap-2 items-center text-xs"><span>{filtered.length} records</span><button className={button} disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><button className={button} disabled={(page+1)*20>=filtered.length} onClick={()=>setPage(p=>p+1)}>Next</button></div></>}
  {dialog&&<div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3"><form role="dialog" aria-modal="true" aria-label="Payroll evidence" onSubmit={submit} className="w-full max-w-2xl max-h-[85dvh] overflow-auto rounded-xl bg-white p-4 space-y-3"><h3 className="font-bold">{dialog==='prepare'?'Prepare payroll':dialog.employee_name+' · '+dialog.period_key}</h3>
  {dialog==='prepare'?<><label className="block text-xs">Employee<select className={field} required value={employeeId} onChange={e=>{setRecoveries({});setAdvances(null);setPreview(null);setEmployeeId(e.target.value);}}><option value="">Choose employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label><p className="text-sm">Base salary: Rs. {money(employee?.salary||0)}</p><label className="block text-xs">Proposed posting date<input className={field} type="date" required value={date} min={period+'-01'} max={today} onChange={e=>setDate(e.target.value)}/></label></>:<><p>Base salary: Rs. {money(dialog.base_salary)}</p><p className="text-xs">Submitted by {dialog.submitted_by}: {dialog.evidence}</p>{dialog.decision?<p className="text-sm">{dialog.decision} by {dialog.reviewed_by}: {dialog.review_evidence}</p>:<label className="block text-xs">Decision<select className={field} value={decision} onChange={e=>setDecision(e.target.value as 'Approved'|'Rejected')}><option disabled={!!dialog.statutory_policy_id&&dialog.submitted_by.trim().toLowerCase()===owner.trim().toLowerCase()}>Approved</option><option>Rejected</option></select></label>}</>}
  {(dialog==='prepare'||!dialog.decision)&&<label className="block text-xs">Supporting evidence<textarea className={field} required rows={3} maxLength={500} disabled={busy||!!pending} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>}
  {dialog==='prepare'&&<div className="rounded-lg border p-3 space-y-2"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={advanced} disabled={busy||!!pending} onChange={e=>{setAdvanced(e.target.checked);setStatutory(false);setPreview(null);}}/>Detailed earnings and deductions</label>{advanced&&<><div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{componentKinds.map(k=><label className="text-xs" key={k}>{k==='UnpaidLeave'?'Unpaid leave':k==='Other'?'Other deduction':k}<input className={field} type="number" min="0" step="0.01" value={amounts[k]||''} disabled={busy||!!pending} onChange={e=>setAmounts(v=>({...v,[k]:e.target.value}))}/></label>)}</div><details className="rounded-lg border p-2" open={selectedRecoveries.length>0||undefined}><summary className="text-xs font-semibold cursor-pointer">Salary advance recovery · Rs. {money(selectedRecoveries.reduce((n,[,v])=>n+Number(v),0))}</summary><div className="mt-2 space-y-2">{advanceError?<p role="alert" className="text-xs text-rose-700">{advanceError}</p>:!advances?<p className="text-xs">{employeeId?'Checking outstanding advances…':'Choose an employee first.'}</p>:!availableAdvances.length?<p className="text-xs">No eligible outstanding advances.</p>:<div className="max-h-40 overflow-auto space-y-1">{availableAdvances.map(a=><label key={a.id} className="grid grid-cols-2 gap-2 items-center text-xs"><span>{a.posting_date} · {a.id.slice(-8)}<strong className="block">Outstanding Rs. {money(a.outstanding)}</strong></span><input aria-label={'Recovery for advance '+a.id} className={field} type="number" min="0" max={a.outstanding} step="0.01" placeholder="Recovery amount" disabled={busy||!!pending} value={recoveries[a.id]||''} onChange={e=>setRecoveries(v=>({...v,[a.id]:e.target.value}))}/></label>)}</div>}{!recoveryValid&&<p role="alert" className="text-xs text-rose-700">Recovery must match an eligible advance and cannot exceed its outstanding balance. Clear invalid selections or restore the original date.</p>}{selectedRecoveries.length>0&&<button type="button" className={button} disabled={busy||!!pending} onClick={()=>setRecoveries({})}>Clear recoveries</button>}<p className="text-xs text-slate-500">Proposed deductions only; no advance is settled or reserved until financial posting.</p></div></details><label className="block text-xs">Calculation policy reference<input className={field} maxLength={500} value={policy} onChange={e=>setPolicy(e.target.value)}/></label><label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={statutory} disabled={busy||!!pending} onChange={e=>{setStatutory(e.target.checked);setPreview(null);}}/>Preview statutory contributions using approved policy</label>{statutory&&<label className="block text-xs">Provisional employee eligibility evidence<textarea className={field} maxLength={500} rows={2} value={eligibility} onChange={e=>setEligibility(e.target.value)}/></label>}<p className="text-xs text-amber-800">{statutory?'Statutory calculation uses independently reviewed records. Saving creates provisional evidence only; legal compliance and financial posting remain unverified.':'Provisional calculation only. EPF and ETF are not included; selected advance recoveries are provisional; check outstanding advances before posting.'}</p><button type="button" className={button} disabled={busy||!!pending||!employee||!recoveryValid||!policy.trim()||!evidence.trim()||(statutory&&!eligibility.trim())} onClick={()=>void calculate()}>Calculate salary</button>{previewValid&&preview&&<div className="grid grid-cols-2 gap-2 text-sm bg-slate-50 rounded p-2"><span>Gross: Rs. {money(preview.result.grossSalary)}</span><span>Deductions: Rs. {money(preview.result.totalDeductions)}</span><strong>Provisional net: Rs. {money(preview.result.netSalary)}</strong><span>Pre-leave employer cost (snapshot): Rs. {money(preview.result.employerCost)}</span>{statutory&&preview.result.contributions?.map(c=><div key={c.id} className="text-xs"><strong>{c.id.replace('statutory-','').replace(/-/g,' ')}</strong><p>Basis: Rs. {money(c.basis)}</p><p>Contribution: Rs. {money(c.amount)}</p></div>)}</div>}</>}</div>}
  {dialog!=='prepare'&&dialog.calculation_inputs&&<div className="rounded border p-2 text-xs space-y-1"><strong>Saved detailed calculation · provisional</strong><p>Policy: {dialog.calculation_inputs.policyReference}</p>{[...dialog.calculation_inputs.earnings,...dialog.calculation_inputs.deductions].map(c=><p key={c.id}>{c.kind==='AdvanceRecovery'?'Advance recovery '+c.id.slice(8):c.kind}: Rs. {money(c.amount)} — {c.evidence}</p>)}<p>Gross: Rs. {money(dialog.gross_salary||0)} · deductions: Rs. {money(dialog.total_deductions||0)}</p><strong>Provisional net: Rs. {money(dialog.net_salary||0)}</strong>{dialog.statutory_policy_id&&<><p>Approved source policy: {dialog.statutory_policy_id}</p><p>Eligibility record: {dialog.statutory_eligibility_id}</p>{dialog.calculation_results?.contributions?.map(c=><p key={c.id}>{c.id}: Rs. {money(c.amount)} (basis Rs. {money(c.basis)})</p>)}<p>Pre-leave employer cost (snapshot): Rs. {money(dialog.employer_cost||0)}</p></>}<p>Statutory compliance verification pending.</p></div>}
  {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={()=>setDialog(null)}>Close</button>{(dialog==='prepare'||!dialog.decision)&&<button type="submit" className={button} disabled={!ready||busy||!!pending||!evidence.trim()||(dialog==='prepare'&&advanced&&(!previewValid||!recoveryValid))}>Save evidence</button>}</div></form></div>}
 </section>;
}
