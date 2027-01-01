import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';

type Target={paper:'A4'|'ARS-240x270';queue:string};
function readTarget(key:string):Target|null{
  try{
    const value=JSON.parse(localStorage.getItem(key)||'null');
    if((value?.paper==='A4'||value?.paper==='ARS-240x270')&&/^[0-9a-f]{64}$/.test(value.queue))
      return {paper:value.paper,queue:value.queue};
  }catch{}
  return null;
}

type Mode='retail'|'wholesale'|'dealer';
type Format='a4'|'thermal'|'thermal58';
type Choice=Format|Target['paper'];
const driverPaper=(value:string):value is Target['paper']=>value==='A4'||value==='ARS-240x270';
const trade=(mode?:Mode)=>mode==='wholesale'||mode==='dealer';
function preferenceKey(scope:string,mode?:Mode){
  return scope?'ars:invoice-paper:v2:'+scope+':'+(mode||'standard'):'';
}
function storedPreference(key:string):Choice|null{
  try{
    const value=key&&localStorage.getItem(key);
    if(value==='a4'||value==='thermal'||value==='thermal58'||driverPaper(value||''))return value as Choice;
  }catch{}
  return null;
}
export function preferredReceipt(scope:string,mode:Mode):Format{
  const preferred=storedPreference(preferenceKey(scope,mode));
  if(preferred==='thermal'||preferred==='thermal58'||preferred==='a4')return preferred;
  return !preferred&&mode==='retail'?'thermal':'a4';
}
type Selection={verified?:boolean;key:string;choice:Choice;target:Target|null;checking:boolean;message:string};
function initialSelection(scope:string,mode:Mode|undefined,format:Format):Selection{
  const key=preferenceKey(scope,mode);
  const stored=storedPreference(key);
  // Keep an existing PC's verified driver binding, including single-sheet A4.
  const target=key?readTarget(stored?key+':driver':'ars:epson:v1:'+scope):null;
  const choice=format!=='a4'?format:stored&&driverPaper(stored)?stored:
    stored?'a4':target?.paper??(trade(mode)?'ARS-240x270':'a4');
  return {key,choice,target:target?.paper===choice?target:null,checking:false,message:''};
}
export function useEpsonPaper(scope:string,request:(url:string,options:RequestInit)=>Promise<Response>,busy:boolean,
  mode:Mode|undefined,format:Format,review:boolean,onFormat:(format:Format)=>void){
  const key=preferenceKey(scope,mode);
  const [state,setState]=useState<Selection>(()=>initialSelection(scope,mode,format));
  const sequence=useRef(0);
  const aligned=state.key===key&&(driverPaper(state.choice)?'a4':state.choice)===format;
  const current=aligned?state:initialSelection(scope,mode,format);
  const {target,choice}=current;
  useLayoutEffect(()=>{
    if(!aligned){sequence.current++;setState(initialSelection(scope,mode,format));}
  },[aligned,scope,mode,format]);
  useLayoutEffect(()=>()=>{sequence.current++;},[key]);
  const needsCheck=!!key&&driverPaper(choice)&&!current.verified&&!current.checking;
  const checking=current.checking||(review&&needsCheck);
  function remember(next:Selection){
    let message=next.message;
    try{
      if(next.target)localStorage.setItem(key+':driver',JSON.stringify(next.target));
      else localStorage.removeItem(key+':driver');
      localStorage.setItem(key,next.choice);
    }catch{message='Selected for this session only.';}
    setState({...next,message});
  }
  async function choose(paper:Choice,automatic=false){
    if(!key||busy)return;
    const check=++sequence.current;
    if(!automatic)onFormat(driverPaper(paper)?'a4':paper);
    if(!driverPaper(paper)){
      remember({key,choice:paper,target:null,checking:false,message:''});
      return;
    }
    setState({key,choice:paper,target:null,checking:true,message:''});
    try{
      const res=await request('/api/epson/check',{method:'POST',body:JSON.stringify({paper})});
      const data=await res.json();
      if(!res.ok||data.paper!==paper||typeof data.queue!=='string'||!/^[0-9a-f]{64}$/.test(data.queue))
        throw Error(data.error||'Printer unavailable.');
      if(check!==sequence.current)return;
      if(automatic&&current.target&&current.target.queue!==data.queue)throw Error('The Epson queue changed. Select it again to confirm.');
      remember({verified:true,key,choice:paper,target:{paper,queue:data.queue},checking:false,message:'Driver confirmed.'});
    }catch(error){
      // No silent switch to a different printer. Keep the saved preference for a later session.
      if(check===sequence.current)setState({key,choice:'a4',target:null,checking:false,
        message:'Using A4 preview. '+(error instanceof Error?error.message:'Printer unavailable.')});
    }
  }
  // Browsing and mode switches never issue a printer request. Validate a
  // stored queue or new trade default on review, without printing or blocking Save invoice.
  useEffect(()=>{
    if(!review||!needsCheck||busy||!driverPaper(choice))return;
    const timer=window.setTimeout(()=>void choose(choice,true),0);
    return ()=>window.clearTimeout(timer);
  },[review,needsCheck,busy,choice,key]);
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
  const options=<>
    <option value="ARS-240x270">Epson LQ-310 · 240 × 270 mm</option>
    <option value="A4">Epson LQ-310 · A4</option>
    <option value="a4">A4 invoice · PDF / other printer</option>
  </>;
  const selector=(disabled:boolean)=><div className="min-w-0 max-w-full text-xs">
    <label className="flex flex-wrap items-center gap-2 font-semibold text-slate-700">Print on
      <select aria-label="Receipt format" disabled={disabled||busy||current.checking||printing||!key}
        className="max-w-full rounded-lg border border-slate-300 bg-white p-2 text-xs" value={choice}
        onChange={e=>void choose(e.target.value as Choice)}>
        {options}
        <option value="thermal">Thermal · 80 mm</option>
        <option value="thermal58">Thermal · 58 mm</option>
      </select>
    </label>
    {needsCheck&&<p className="mt-1 text-slate-600">Driver check at review</p>}
    {current.checking&&<p role="status">Checking the Epson driver…</p>}
    {!target&&current.message&&<p className="mt-1 max-w-72 text-amber-900" role="status">{current.message}</p>}
  </div>;
  const control=key&&<div className="review-printer my-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800">
    <label className="flex flex-wrap items-center justify-between gap-1 font-semibold">Invoice printer
      <select className="max-w-full rounded border border-slate-300 bg-white p-1.5"
        disabled={busy||current.checking||printing} value={choice} onChange={e=>void choose(e.target.value as Choice)}>
        {options}
        {(choice==='thermal'||choice==='thermal58')&&<option value={choice}>Thermal · {choice==='thermal'?80:58} mm</option>}
      </select>
    </label>
    <div role="status" className="mt-1 text-slate-600">{checking?'Checking the Windows driver without printing…':current.message}</div>
    {needsCheck&&!review&&!target&&<button type="button" className="mt-2 font-semibold underline" disabled={busy} onClick={()=>void choose(choice)}>Check Epson driver</button>}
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
        <p>This PC remembers the paper for this shop, user and pricing mode. Choose the loaded paper to check the Epson driver without printing.</p>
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
  return {target,checking:checking||printing,control,setup,settings,selector};
}
