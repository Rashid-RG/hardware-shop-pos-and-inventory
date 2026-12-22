import React,{useState} from 'react';

type Entry = {
  kind:'customer'|'product'|'invoice'|'draft';
  id:string; label:string; summary:string; blocked:string;
  revision:string; confirmation:string;
};
type Props={shopId:string;shopName:string;onChanged:()=>Promise<void>;
  request:(url:string,init:RequestInit)=>Promise<Response>};

export default function TestRecordCleanup({shopId,shopName,onChanged,request}:Props){
  const [rows,setRows]=useState<Entry[]|null>(null);
  const [selected,select]=useState<Entry|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [confirmation,setConfirmation]=useState('');
  const [password,setPassword]=useState('');
  const [reviewed,setReviewed]=useState(false);
  function pick(row:Entry|null){
    select(row);setConfirmation('');setPassword('');setReviewed(false);
  }
  async function run(entry:Entry|null){
    if(busy)return;
    setBusy(true);setMessage('');
    const data=entry?{kind:entry.kind,id:entry.id,revision:entry.revision,confirmation,password,reviewed}:{};
    pick(null);setRows(null);
    try{
      const response=await request('/api/admin/test-records/'+(entry?'apply':'review'),{
        method:'POST',headers:{'X-Shop-Id':shopId},body:JSON.stringify(data)
      });
      const result=await response.json();
      if(!response.ok){setMessage(result.error||'Review unavailable. Check administrator access.');return;}
      if(!entry){setRows(result.records);return;}
      if(result.success!==true)throw Error();
      setMessage(entry.kind==='invoice'?'Refund recorded. The invoice remains in history.':'Test record removed. Audit history retained.');
      try{await onChanged();}catch{setMessage('Change saved. Reopen ARS to refresh your records.');}
    }catch{
      setMessage(entry?'Result uncertain. Review records before retrying.':'Could not load test records.');
    }finally{setBusy(false);}
  }
  return <section className="mt-4 border-t pt-4 text-sm text-slate-800">
    <h3 className="font-semibold">Clean up test records · {shopName}</h3>
    <p className="my-2 text-slate-600">Review customers and products starting with TEST or [TEST], your saved billing draft and related invoices. A name alone cannot prove that a record is a test. Verify each ID. Never rename a real record to remove it.</p>
    <p className="mb-3 text-slate-600">Finish other work and verify a backup first. Posted invoices remain in history. Only eligible test cash sales can be reversed here.</p>
    <button type="button" className="rounded-lg border px-3 py-2 font-semibold disabled:opacity-50" disabled={busy||!shopId} onClick={()=>run(null)}>{busy?'Checking…':'Review test records'}</button>
    <p role="status" className="my-2 font-medium">{message}</p>
    {rows?.length===0&&<p>No matching test records in this branch.</p>}
    {rows?.map(row=><article key={row.kind+row.id} className="my-2 rounded-lg border p-3">
      <div className="text-xs font-bold uppercase text-slate-500">{row.kind}</div>
      <strong>{row.label}</strong>
      <div className="break-all font-mono text-xs">{row.id}</div>
      <p className="my-1">{row.summary}</p>
      {row.blocked?<p className="text-amber-800">Protected · {row.blocked}</p>:
        selected!==row?<button type="button" className="rounded border px-3 py-1 font-semibold" onClick={()=>pick(row)}>Review action</button>:
        <div className="mt-3 space-y-3 rounded-lg bg-amber-50 p-3">
          {row.kind==='invoice'&&<strong>Refund changes stock and accounting. No external payment is issued.</strong>}
          <label className="block"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/> I verified a backup and confirmed this is test data only.</label>
          <label className="block">Type <code className="select-all break-all">{row.confirmation}</code>
            <input autoComplete="off" className="block w-full rounded border p-2" value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>
          <label className="block">Current administrator password
            <input type="password" autoComplete="off" className="block w-full rounded border p-2" value={password} onChange={e=>setPassword(e.target.value)}/></label>
          <button type="button" className="mr-3 rounded border px-3 py-2" onClick={()=>pick(null)}>Cancel</button>
          <button type="button" className="rounded bg-red-800 px-3 py-2 text-white disabled:opacity-40" disabled={busy||!reviewed||!password||confirmation!==row.confirmation} onClick={()=>run(row)}>
            {row.kind==='invoice'?'Refund test invoice':row.kind==='draft'?'Discard test draft':'Remove test '+row.kind}
          </button>
        </div>}
    </article>)}
  </section>;
}
