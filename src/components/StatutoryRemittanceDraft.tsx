import {PayrollAction} from './PayrollPosting';
import {useWorkCopy} from './WorkRecovery';
import React,{useEffect,useState} from 'react';
type Fund='EPF'|'ETF';
type Allocation={accrualId:string;employeeName:string;fund:Fund;outstanding:string|null;reconciliationRequired:boolean};
type Bank={id:string;name:string;balance:string;commitments:string;available:string;future_movements:boolean};
const cents=(v:string)=>{if(!/^-?\d{1,18}(\.\d{1,2})?$/.test(v))return null;const neg=v.startsWith('-');const [w,f='']=v.replace('-','').split('.');return (BigInt(w)*100n+BigInt(f.padEnd(2,'0')))*(neg?-1n:1n);};
const fmt=(v:bigint)=>{const n=v<0n?-v:v;return (v<0n?'-':'')+(n/100n).toLocaleString('en-LK')+'.'+String(n%100n).padStart(2,'0');};
const field='w-full rounded-lg border border-slate-300 p-2 text-sm';
const button='rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50';
export default function StatutoryRemittanceDraft({shopId,authToken,period,allocations,onClose,onPosted}:{shopId:string;authToken:string;period:string;allocations:Allocation[];onClose:()=>void;onPosted:()=>void;key?:string}){
 const [fund,setFund]=useState<Fund>('EPF'),[bankId,setBankId]=useState(''),[banks,setBanks]=useState<Bank[]|null>(null),[day,setDay]=useState(''),[error,setError]=useState(''),[receipt,setReceipt]=useState(''),[evidence,setEvidence]=useState(''),[amounts,setAmounts]=useState<Record<string,string>>({}),[page,setPage]=useState(0);
  const finish=useWorkCopy('Statutory remittance',true,{fund,bankId,day,receipt,evidence,amounts},d=>{
    if(!banks)return false;
    setFund(d.fund);setBankId(d.bankId);setDay(d.day);
    setReceipt(d.receipt);setEvidence(d.evidence);setAmounts(d.amounts);
  },false,!!(bankId||receipt||evidence||Object.values(amounts).some(Boolean)));

 useEffect(()=>{const c=new AbortController();fetch('/api/ars/payroll/statutory-settlements/banks',{headers:{Authorization:'Bearer '+authToken,'X-Shop-Id':shopId},cache:'no-store',signal:c.signal}).then(async r=>{const d=await r.json();if(!r.ok||d.postingEnabled!==false||typeof d.day!=='string'||!Array.isArray(d.accounts)||d.accounts.some((b:Bank)=>!b||typeof b.id!=='string'||typeof b.name!=='string'||typeof b.future_movements!=='boolean'||![b.balance,b.commitments,b.available].every(v=>typeof v==='string'&&cents(v)!==null)))throw Error(d.error||'Bank availability could not be confirmed.');if(!c.signal.aborted){setBanks(d.accounts);setDay(d.day);}}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[shopId,authToken]);
 const rows=allocations.filter(a=>a.fund===fund&&!a.reconciliationRequired&&a.outstanding!==null&&(cents(a.outstanding)??0n)>0n);
 const blocked=allocations.some(a=>a.fund===fund&&a.reconciliationRequired);
 const bank=banks?.find(b=>b.id===bankId);
 const selected=rows.filter(a=>!!amounts[a.accrualId]?.trim());
 const invalid=selected.some(a=>{const n=cents(amounts[a.accrualId]);return n===null||n<=0n||n>(cents(a.outstanding!)??0n);});
 const total=selected.reduce((n,a)=>n+(cents(amounts[a.accrualId])??0n),0n);
 const ready=!!bank&&!bank.future_movements&&!blocked&&!invalid&&total>0n&&total<=99999999999999n&&total<=(cents(bank.available)??-1n)&&selected.length<=500&&!!receipt.trim()&&!!evidence.trim();
 return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"><section role="dialog" aria-modal="true" aria-label="Prepare statutory remittance" className="w-full max-w-3xl max-h-[90dvh] overflow-auto rounded-xl bg-white p-4 space-y-3">
 <header className="flex justify-between items-center"><div><h3 className="font-bold">Prepare remittance · {period}</h3><p className="text-xs text-slate-500">Record an existing receipt · no bank transfer</p></div><button className={button} onClick={onClose}>Close</button></header>
 <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs font-semibold">Fund<select className={field} value={fund} onChange={e=>{setFund(e.target.value as Fund);setAmounts({});setPage(0);}}><option>EPF</option><option>ETF</option></select></label><label className="text-xs font-semibold">Bank account<select className={field} value={bankId} onChange={e=>setBankId(e.target.value)}><option value="">Select bank</option>{banks?.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label></div>
 {error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}{!banks&&!error&&<p role="status" className="text-xs">Loading banks…</p>}
 {banks?.length===0&&<p className="text-xs">No active bank accounts.</p>}
 {bank&&<div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2 text-xs">{[['Recorded balance',bank.balance],['Cheque commitments',bank.commitments],['Available',bank.available]].map(([label,v])=><div key={label}><p>{label}</p><strong>Rs. {fmt(cents(v)??0n)}</strong></div>)}<p className="col-span-3 text-slate-600">As of {day}. Not a reservation or bank statement.</p></div>}
 {bank?.future_movements&&<p role="alert" className="text-xs text-amber-800">Future bank movements require reconciliation.</p>}{blocked&&<p role="alert" className="text-xs text-amber-800">Fund contains unresolved payroll exceptions.</p>}
 <div className="flex justify-between items-center"><strong className="text-sm">Employee allocations</strong><button className={button} onClick={()=>setAmounts(Object.fromEntries(rows.map(a=>[a.accrualId,a.outstanding!])))}>Allocate all outstanding</button></div>
 <div className="max-h-[30dvh] overflow-auto"><table className="w-full text-xs"><thead className="sticky top-0 bg-slate-100"><tr><th className="p-2 text-left">Employee</th><th className="text-right">Outstanding</th><th className="text-right">Payment (LKR)</th></tr></thead><tbody>{rows.slice(page*8,page*8+8).map(a=><tr key={a.accrualId} className="border-b"><td className="p-2">{a.employeeName}</td><td className="text-right">{a.outstanding}</td><td className="p-1 w-32"><input aria-label={'Payment for '+a.employeeName} className={field} inputMode="decimal" value={amounts[a.accrualId]||''} onChange={e=>setAmounts(v=>({...v,[a.accrualId]:e.target.value}))}/></td></tr>)}</tbody></table>{!rows.length&&<p className="p-2 text-xs">No eligible outstanding allocations.</p>}</div>
 <div className="flex gap-2 items-center text-xs"><span>{rows.length} eligible records</span><button className={button} disabled={!page} onClick={()=>setPage(p=>p-1)}>Previous</button><button className={button} disabled={(page+1)*8>=rows.length} onClick={()=>setPage(p=>p+1)}>Next</button></div>
 <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs font-semibold">Official receipt reference<input className={field} maxLength={160} value={receipt} onChange={e=>setReceipt(e.target.value)}/></label><label className="text-xs font-semibold">Supporting evidence<input className={field} maxLength={500} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label></div>
 <div className="rounded-lg border p-3"><p className="text-xs">Total prepared · {selected.length} allocations</p><strong className="text-xl">Rs. {fmt(total)}</strong><p role="status" className="text-xs mt-1">{ready?'Review the bank and official receipt before recording.':'Complete valid allocations, bank selection and evidence. Outstanding and available funds must not be exceeded.'}</p>{invalid&&<p role="alert" className="text-xs text-rose-700">One or more amounts are invalid or exceed outstanding liability.</p>}</div>
 <PayrollAction kind="remit" source={fund} label={fund+' · '+period} balance={fmt(total).replaceAll(',','')} disabled={!ready}
  remittance={{fund,period,accountId:bankId,evidence:evidence.trim(),receiptReference:receipt.trim(),allocations:selected.map(a=>({accrualId:a.accrualId,amount:amounts[a.accrualId].trim(),expectedOutstanding:a.outstanding!}))}}
  onPosted={()=>{finish();onPosted();}}/>
 </section></div>;
}
