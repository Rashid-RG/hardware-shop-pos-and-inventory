import React,{useEffect,useRef,useState} from 'react';

type Target={paper:'A4'|'ARS-240x270';queue:string};
function readTarget(key:string):Target|null{
  try{
    const value=JSON.parse(localStorage.getItem(key)||'null');
    if((value?.paper==='A4'||value?.paper==='ARS-240x270')&&/^[0-9a-f]{64}$/.test(value.queue))
      return {paper:value.paper,queue:value.queue};
  }catch{}
  return null;
}

export function useEpsonPaper(scope:string,request:(url:string,options:RequestInit)=>Promise<Response>,busy:boolean){
  const key=scope?'ars:epson:v1:'+scope:'';
  const [state,setState]=useState(()=>({key,target:key?readTarget(key):null,message:'',checking:false}));
  const sequence=useRef(0);
  useEffect(()=>{
    setState({key,target:key?readTarget(key):null,message:'',checking:false});
    return ()=>{sequence.current++};
  },[key]);
  const target=state.key===key?state.target:null;
  const checking=state.key===key&&state.checking;
  async function choose(paper:string){
    const check=++sequence.current;
    try{localStorage.removeItem(key);}catch{}
    setState({key,target:null,message:'',checking:!!paper});
    if(!paper)return;
    try{
      const res=await request('/api/epson/check',{method:'POST',body:JSON.stringify({paper})});
      const data=await res.json();
      if(!res.ok||data.paper!==paper||!/^[0-9a-f]{64}$/.test(data.queue))throw Error(data.error||'Printer unavailable.');
      if(check!==sequence.current)return;
      const next={paper:data.paper,queue:data.queue};
      let message='Driver confirmed. Selection saved on this PC.';
      try{localStorage.setItem(key,JSON.stringify(next));}catch{message='Selected for this session only.';}
      setState({key,target:next,message,checking:false});
    }catch(error){
      if(check===sequence.current)setState({key,target:null,checking:false,message:error instanceof Error?error.message:'Printer unavailable.'});
    }
  }
  const [printing,setPrinting]=useState(false);
  const [feedback,setFeedback]=useState('');
  const inFlight=useRef(false);
  useEffect(()=>setFeedback(''),[key,target]);
  async function testPage(){
    if(!target||inFlight.current||busy||checking)return;
    if(!window.confirm('Print one Epson alignment page on '+(target.paper==='A4'?'A4':'240 × 270 mm paper')+'? No transaction will be saved.'))return;
    const current=sequence.current;
    inFlight.current=true;setPrinting(true);setFeedback('');
    try{
      const response=await request('/api/epson/test-page',{method:'POST',body:JSON.stringify({...target,confirmation:'PRINT ONE TEST PAGE'})});
      const result=await response.json();
      if(current===sequence.current)setFeedback(response.ok&&result.ok?result.message:result.error||'Check the print queue before retrying.');
    }catch{if(current===sequence.current)setFeedback('Print status unknown. Check the queue and paper before retrying.');}
    finally{inFlight.current=false;setPrinting(false);}
  }
  const control=key&&<div className="my-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800">
    <label className="flex flex-wrap items-center justify-between gap-1 font-semibold">Invoice printer
      <select className="max-w-full rounded border border-slate-300 bg-white p-1.5"
        disabled={busy||checking||printing} value={target?.paper||''} onChange={e=>void choose(e.target.value)}>
        <option value="">PDF preview</option>
        <option value="ARS-240x270">Epson LQ-310 · 240 × 270 mm</option>
        <option value="A4">Epson LQ-310 · A4</option>
      </select>
    </label>
    <div role="status" className="mt-1 text-slate-600">{checking?'Checking the Windows driver without printing…':state.key===key&&state.message}</div>
    {target&&<p className="mt-1 font-medium text-amber-900">{target.paper==='A4'?'Load an A4 sheet and select single-sheet feed.':'Load 240 × 270 mm forms and select tractor feed.'} Prints directly. <button type="button" disabled={busy||checking||printing} className="underline" onClick={()=>void choose(target.paper)}>Recheck</button></p>}
  </div>;
  const [settings,setSettings]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(settings)dialog.current?.showModal();},[settings]);
  const setup=key&&<>
    <button type="button" disabled={busy} onClick={()=>setSettings(true)} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800">Printer settings</button>
    {settings&&<dialog ref={dialog} aria-labelledby="printer-heading" onClose={()=>setSettings(false)}
      onCancel={e=>{if(printing)e.preventDefault();}} className="m-auto w-[min(95vw,30rem)] rounded-xl p-0 shadow-xl backdrop:bg-slate-950/40">
      <h3 id="printer-heading" className="bg-[#182a45] px-5 py-3 font-bold text-white">Invoice printer &amp; test print</h3>
      <div className="space-y-3 p-5 text-sm text-slate-700">
        <p>Choose the loaded paper for this shop and user. Selection checks the driver without printing. Thermal receipts keep their own format.</p>
        {control}
        <p>Print a single alignment page without creating a customer, invoice or payment.</p>
        {feedback&&<p role="status" className="rounded bg-slate-100 p-2">{feedback}</p>}
        <div className="flex justify-between gap-3">
          <button type="button" disabled={printing||checking} className="rounded border px-3 py-2" onClick={()=>dialog.current?.close()}>Done</button>
          <button type="button" disabled={busy||printing||checking||!target} onClick={()=>void testPage()} className="rounded bg-amber-400 px-3 py-2 font-bold text-slate-950 disabled:opacity-50">{printing?'Sending…':'Print test page'}</button>
        </div>
      </div>
    </dialog>}
  </>;
  return {target,checking:checking||printing,control,setup,settings};
}
