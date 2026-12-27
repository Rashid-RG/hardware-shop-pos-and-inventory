import {useWorkCopy} from './WorkRecovery';
import React,{useEffect,useRef,useState} from 'react';
import {AccountingEditorModal} from './AccountingEditorModal';
import {useWorkspaceBlocker} from '../utils/useWorkspaceBlocker';
type Props={authToken:string;shopId:string;canManage:boolean;key?:string};
type Account={code:string;name:string;kind:string;active:boolean};
type Financial={id:string;name:string;kind:string;active:boolean};
type Mapping={kind:string;sourceId:string;accountCode:string;evidence:string;recorded_by:string;name:string;active:boolean};
type Partner={id:string;name:string};
type Source={kind:string;sourceId:string;label:string;classification:string};
const controls:Source[]=[
 ['supplierAdvances','Supplier advances','Asset'],['receivables','Customer receivables','Asset'],['inventory','Inventory','Asset'],['cheques','Cheques receivable','Asset'],['fixedAssets','Fixed assets','Asset'],
 ['importPayables','Import creditor payables','Liability'],['supplierPayables','Supplier payables','Liability'],['customerCredits','Customer credit balances','Liability'],['loans','Loans','Liability'],['tax','Taxes','Liability'],
 ['capital','Partner capital','Equity'],['retainedEarnings','Retained earnings','Equity'],['sales','Wholesale sales','Revenue'],['costOfGoods','Cost of goods sold','Expense'],
 ['purchaseReturnVariance','Purchase return variance','Expense'],['inventoryRounding','Inventory rounding adjustments','Expense'],['operatingExpense','Operating expenses','Expense'],['salary','Salaries','Expense'],['salaryPayable','Salary payable','Liability']
].map(([kind,label,classification])=>({kind,label,classification,sourceId:'control'}));
const button='border rounded-lg px-3 py-2 text-sm disabled:opacity-50';
const field='w-full border rounded-lg p-2 text-sm';
export default function LedgerMappingPanel(props:Props){return <Mappings key={JSON.stringify([props.shopId,props.authToken,props.canManage])} {...props}/>;}
function Mappings({authToken,shopId,canManage}:Props){
 const [data,setData]=useState<{accounts:Account[];financial:Financial[];mappings:Mapping[];partners:Partner[]}|null>(null);
 const [revision,setRevision]=useState(0),[error,setError]=useState(''),[message,setMessage]=useState(''),[search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[page,setPage]=useState(0);
 const [selected,setSelected]=useState<Source|null>(null),[code,setCode]=useState(''),[evidence,setEvidence]=useState(''),[busy,setBusy]=useState(false);
  const finishLedgerMappingDraft=useWorkCopy('Ledger mapping',!!selected,{code,evidence,sourceId:selected?.sourceId,kind:selected?.kind},d=>{
    if(!data)return false;
    const target=sources.find(x=>x.sourceId===d.sourceId&&x.kind===d.kind);if(!target)return false;setSelected(target);
    setCode(d.code);setEvidence(d.evidence);
  });

 const live=useRef(true),lock=useRef(false);
 useWorkspaceBlocker(()=>lock.current||busy||!!selected);
 const closeMapping=()=>{if(lock.current||busy)return;if((code||evidence)&&!window.confirm('Discard unrecorded account mapping details? No mapping will be saved.'))return;setSelected(null);setCode('');setEvidence('');setError('');};
 const headers={Authorization:'Bearer '+authToken,'X-Shop-Id':shopId,'Content-Type':'application/json'};
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 useEffect(()=>{const c=new AbortController();setData(null);setError('');
 Promise.all(['/api/ledger/accounts','/api/financial-accounts','/api/ledger/mappings',...(canManage?['/api/ledger/partner-mapping-sources']:[])].map(async path=>{const r=await fetch(path,{headers,cache:'no-store',signal:c.signal});const d=await r.json();if(!r.ok||!Array.isArray(d))throw Error(d.error||'Unable to load mapping data.');return d;})).then(([accounts,financial,mappings,partners=[]])=>{if(!c.signal.aborted)setData({accounts,financial,mappings,partners});}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[revision]);
 const sources=[...controls,...(data?.partners||[]).flatMap(p=>[{kind:'partnerCapital',sourceId:p.id,label:p.name+' · Capital',classification:'Equity'},{kind:'partnerDrawings',sourceId:p.id,label:p.name+' · Drawings',classification:'Equity'}]),...(data?.financial||[]).filter(f=>f.active&&['Office Cash','Bank','Representative Cash'].includes(f.kind)).map(f=>({kind:'financialAccount',sourceId:f.id,label:f.name+' · '+f.kind,classification:'Asset'}))];
 const mapped=(s:Source)=>data?.mappings.find(m=>m.kind===s.kind&&m.sourceId===s.sourceId);
 const choices=(data?.accounts||[]).filter(a=>a.active&&a.kind===selected?.classification&&!data?.mappings.some(m=>m.accountCode===a.code));
 const filtered=sources.filter(s=>s.label.toLowerCase().includes(search.trim().toLowerCase())&&(filter==='all'||(filter==='missing'?!mapped(s):!!mapped(s))));
 const size=15,p=Math.min(page,Math.max(0,Math.ceil(filtered.length/size)-1));
 const save=async(e:React.FormEvent)=>{e.preventDefault();if(!selected||!canManage||lock.current||!choices.some(a=>a.code===code)||!evidence.trim())return;
 if(!window.confirm('Save this permanent account mapping? Corrections require an audited amendment.'))return;
 lock.current=true;setBusy(true);setError('');setMessage('');
 try{const r=await fetch('/api/ledger/mappings',{method:'POST',headers,body:JSON.stringify({kind:selected.kind,sourceId:selected.sourceId,accountCode:code,evidence:evidence.trim()})});const d=await r.json();if(!r.ok||typeof d.replayed!=='boolean')throw Error(d.error||'Mapping not confirmed.');if(live.current){finishLedgerMappingDraft();setSelected(null);setMessage('Mapping saved. Accounting activation is unchanged.');setRevision(n=>n+1);}}
 catch(e){if(live.current)setError((e instanceof Error?e.message:'Mapping not confirmed.')+' Refresh before retrying if the outcome is uncertain.');}finally{lock.current=false;if(live.current)setBusy(false);}};
 return <section className="border rounded-xl bg-white p-4 space-y-3"><header className="flex flex-wrap justify-between gap-2"><div><h3 className="text-lg font-bold">Financial account mappings</h3><p className="text-xs text-slate-500">Connect operational balances to distinct general ledger accounts. Setup only; no posting or activation.</p></div><button className={button} disabled={busy} onClick={()=>setRevision(n=>n+1)}>Refresh</button></header>
 {error&&!selected&&<p role="alert" className="text-red-700 text-sm">{error}</p>}{message&&<p role="status" className="text-green-700 text-sm">{message}</p>}
 {!data&&!error&&<p className="text-sm">Loading mappings…</p>}
 {data&&<><p className="text-sm">{sources.filter(s=>mapped(s)).length} mapped · {sources.filter(s=>!mapped(s)).length} unmapped eligible sources</p><p className="text-xs text-slate-500">Settlement accounts, inactive accounts and negative cash balances require separate reconciliation. Missing mappings are not automatically assigned.</p><div className="grid sm:grid-cols-2 gap-2"><input className={field} aria-label="Search operational accounts" placeholder="Search operational accounts" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><select className={field} aria-label="Mapping status" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="all">All sources</option><option value="missing">Unmapped</option><option value="mapped">Mapped</option></select></div><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead className="bg-slate-50"><tr>{['Operational source','Classification','Ledger account','Action'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{filtered.slice(p*size,(p+1)*size).map(s=>{const m=mapped(s);return <tr key={s.kind+':'+s.sourceId} className="border-t"><td className="p-2">{s.label}</td><td className="p-2">{s.classification}</td><td className="p-2">{m?<>{m.accountCode} · {m.name}{!m.active&&<p className="text-red-700">Inactive target — review required</p>}<p className="text-xs text-slate-500">{m.evidence} · {m.recorded_by}</p></>:<span className="text-amber-700">Not mapped</span>}</td><td className="p-2">{!m&&canManage&&<button className={button} disabled={busy} onClick={()=>{setSelected(s);setCode('');setEvidence('');setError('');}}>Map account</button>}</td></tr>;})}</tbody></table>{!filtered.length&&<p className="text-sm p-2">No matching sources.</p>}</div><div className="flex gap-2 items-center text-sm"><span>{filtered.length} results</span><button className={button} disabled={!p} onClick={()=>setPage(p-1)}>Previous</button><button className={button} disabled={(p+1)*size>=filtered.length} onClick={()=>setPage(p+1)}>Next</button></div>{data.mappings.filter(m=>!sources.some(s=>s.kind===m.kind&&s.sourceId===m.sourceId)).map(m=><p key={m.kind+':'+m.sourceId} className="text-sm text-amber-700">Existing mapping needs review: {m.kind} / {m.sourceId} → {m.accountCode}</p>)}</>}
 {selected&&canManage&&<AccountingEditorModal title="Create ledger mapping" subtitle={selected.label+' · '+selected.classification} closeLabel="Close mapping editor" busy={busy} onClose={closeMapping}><form className="min-h-0 flex flex-1 flex-col" onSubmit={save}><div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-3"><label className="block text-sm">Ledger account ({selected.classification})<select className={field} required disabled={busy} value={code} onChange={e=>setCode(e.target.value)}><option value="">Choose account</option>{choices.map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>{!choices.length&&<p className="text-sm">Create an unused active account with this classification in Chart of Accounts first, then refresh.</p>}<label className="block text-sm">Supporting evidence<textarea className={field} required maxLength={500} disabled={busy} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>{error&&<p role="alert" className="text-red-700 text-sm">{error}</p>}</div><footer className="shrink-0 flex justify-end gap-2 border-t bg-white p-4"><button type="button" className={button} disabled={busy} onClick={closeMapping}>Cancel</button><button type="submit" className="rounded-lg bg-[#182a45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy||!code||!evidence.trim()}>Save mapping</button></footer></form></AccountingEditorModal>}
 </section>;
}
