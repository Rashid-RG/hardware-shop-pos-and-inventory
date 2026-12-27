import React,{createContext,useContext,useLayoutEffect,useRef,useState} from 'react';
import {openVault,workSnapshot} from '../utils/workRecovery.mjs';
import {createResumeJournal} from '../utils/workspaceResume.mjs';
import {ResumeContext} from './WorkspaceResume';
import {desktopCloseBridge} from '../utils/desktopCloseBridge.mjs';

type Vault=Awaited<ReturnType<typeof openVault>>;
type Item={title:string;slot:string;at:number;fields:Record<string,unknown>};
type Write=(slot:string,title:string,fields:Record<string,unknown>)=>void;
const Context=createContext<Write|null>(null);
export function useWorkCopy(title:string,active:boolean,fields:Record<string,unknown>){
 const write=useContext(Context),previous=useRef<string|undefined>(undefined),slot=useRef('');
 useLayoutEffect(()=>{
  if(!active){slot.current='';previous.current=undefined;return;}
  let value:string;
  try{value=workSnapshot(fields);}catch{write?.('',title,{});return;}
  if(!slot.current){
   try{slot.current=crypto.randomUUID();}catch{write?.('',title,{});return;}
   // Initial form defaults and data loaded from historical records are not edits.
   if(previous.current===undefined){previous.current=value;return;}
  }
  if(previous.current===value)return;
  previous.current=value;
  if(write&&Object.values(fields).some(x=>x!==null&&x!==undefined&&x!==''))write(slot.current,title,fields);
 });
}
function ReadValues({data}:{data:unknown}):React.ReactElement{
 if(data==null||data==='')return <span>—</span>;
 if(typeof data!=='object')return <span className="whitespace-pre-wrap break-words">{String(data)}</span>;
 return <dl className="space-y-1">{Object.entries(data).map(([k,v])=><div key={k} className="border-l pl-3"><dt className="text-xs text-slate-500">{Array.isArray(data)?'Line '+(Number(k)+1):k.replace(/([A-Z])/g,' $1')}</dt><dd><ReadValues data={v}/></dd></div>)}</dl>;
}
type Navigation={tab:string;allowed:string[];enabled:boolean;select:(tab:string)=>void};
export function WorkRecovery({token,shop,children,drive,navigation,billingPaused=false}:{billingPaused?:boolean;navigation:Navigation;drive?:React.ReactNode;token:string;shop:string;children:React.ReactNode;key?:string}){
 const [status,setStatus]=useState(''),[items,setItems]=useState<Item[]|null>(null);
 const vault=useRef<Vault|null>(null),pending=useRef(new Map<string,{title:string;fields:Record<string,unknown>}>()),running=useRef(0),live=useRef(true);
 const [count,setCount]=useState(0);
 const journal=useRef<ReturnType<typeof createResumeJournal>|null>(null);
 // Static rendering has no browser vault or asynchronous effects.
 const [ready,setReady]=useState(()=>!globalThis.window?.document);
 const initial=useRef<{tab:string;form:Record<string,unknown>|null}|null>(null);
 const opened=useRef(false),current=useRef(navigation);
 // The first-login guide and an explicit recovery login must stay in front.
 // Suppress automatic navigation on those launches, but still prepare the
 // encrypted journal for the moment the user enters normal work.
 const restoreOnLaunch=useRef(navigation.enabled);
 const [journalReady,setJournalReady]=useState(false);
 const originalTab=useRef(navigation.tab);
 const lastTab=useRef('');
 useLayoutEffect(()=>{
  current.current=navigation;
  if(!navigation.enabled||!ready||!journalReady||!journal.current)return;
  if(lastTab.current!==navigation.tab){
   initial.current=null;
   lastTab.current=navigation.tab;
   journal.current.enter(navigation.tab);
  }
 },[navigation,ready,journalReady]);
 const slots=useRef(new Set<string>());
 const [failed,setFailed]=useState(false);
 const fail=()=>{if(live.current){setFailed(true);setStatus('Recovery copy unavailable. Keep this form open.');}};
 const flush=async()=>{
  if(!vault.current||running.current||!live.current)return;
  running.current++;
  try{
   while(pending.current.size&&live.current){
    const [slot,job]=pending.current.entries().next().value!;
    await vault.current.put(slot,job.title,job.fields);
    slots.current.add(slot);
    if(live.current)setCount(slots.current.size);
    if(pending.current.get(slot)===job)pending.current.delete(slot);
   }
   if(live.current)setStatus('Recovery copy saved on this device');
  }catch{fail();}finally{running.current--;}
 };
 const save:Write=(slot,title,fields)=>{
  if(!slot){fail();return;}
  pending.current.set(slot,{title,fields});setStatus('Saving recovery copy…');void flush();
 };
 const [attempt,setAttempt]=useState(0);
 const wasPaused=useRef(billingPaused);
 useLayoutEffect(()=>{
  // If opening the workspace raced a disconnect, retry only the read for
  // this operator's vault key. Keep queued local edits and the current tab.
  if(wasPaused.current&&!billingPaused&&!vault.current)setAttempt(n=>n+1);
  wasPaused.current=billingPaused;
 },[billingPaused]);
 useLayoutEffect(()=>{
  live.current=true;
  const controller=new AbortController();
  // Do not trap the operator on a loading screen if device storage is slow.
  const finish=()=>{opened.current=true;setReady(true);};
  const timer=window.setTimeout(finish,1800);
  const forget=()=>{opened.current=true;journal.current?.stop();};
  const invalidate=()=>{
   initial.current=null;
   const active=journal.current;
   if(active){active.invalidate();void active.save(current.current.tab);}
  };
  window.addEventListener('ars:logout',forget);
  window.addEventListener('ars:before-write',invalidate);
  let off=()=>{};
  try{off=desktopCloseBridge().registerBlocker(()=>pending.current.size>0||running.current>0||!!journal.current?.busy());}catch{fail();}
  async function unlock(){
   try{
    if(!shop||!token)throw Error();
    const r=await fetch('/api/work-recovery/key',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),headers:{Authorization:'Bearer '+token,'X-Shop-Id':shop}});
    if(!r.ok)throw Error();
    const secret=(await r.json()).key;
    const v=await openVault(secret,localStorage);
    if(controller.signal.aborted)return;
    vault.current=v;setFailed(false);setStatus('Recovery ready');
    if(!journal.current){
     try{
      const next=createResumeJournal(await openVault(secret,localStorage,true),fail);
      const saved=restoreOnLaunch.current&&!opened.current&&current.current.enabled
        ?await next.read(current.current.allowed):null;
      if(controller.signal.aborted)return;
      journal.current=next;
      // Even if the loading timer has already exposed an editor, publish
      // the journal and capture its current values without late navigation.
      setJournalReady(true);
      const nav=current.current;
      if(!opened.current&&nav.enabled&&saved&&nav.tab===originalTab.current&&nav.allowed.includes(saved.tab)){
       initial.current=saved;lastTab.current=saved.tab;nav.select(saved.tab);
      }
     }catch{if(!controller.signal.aborted)fail();}
    }
    if(controller.signal.aborted)return;
    window.clearTimeout(timer);finish();
    if(pending.current.size)void flush();
    const list=await v.list(true);if(!controller.signal.aborted){for(const item of list)slots.current.add(item.slot);setCount(slots.current.size);}
   }catch{if(!controller.signal.aborted){window.clearTimeout(timer);finish();fail();}}
  }
  void unlock();
  return ()=>{controller.abort();window.clearTimeout(timer);
   window.removeEventListener('ars:logout',forget);
   window.removeEventListener('ars:before-write',invalidate);
   off();live.current=false;vault.current=null;};
 },[attempt,shop,token]);
 const review=async()=>{try{if(!vault.current)return;const list=await vault.current.list(true);if(live.current){setItems(list);slots.current=new Set(list.map(x=>x.slot));setCount(list.length);}}catch{fail();}};
 return <Context.Provider value={save}>
  <div className="ars-status-row mb-1 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs">
   {drive}
   <span role="status" className={failed?'text-red-800':'text-slate-600'}>{failed?'Recovery copy unavailable. Check storage and connection.':billingPaused&&status==='Recovery ready'?'Local draft storage available':status}</span>
   {failed&&<button type="button" className="underline" onClick={()=>setAttempt(n=>n+1)}>Retry</button>}
   {failed&&pending.current.size>0&&<button type="button" className="underline" onClick={()=>{if(!running.current&&window.confirm('Abandon unsaved recovery copies? This will not submit or delete business records.')){pending.current.clear();setStatus('Not saved');setFailed(false);}}}>Abandon unsaved copies</button>}
   <button type="button" className="font-semibold underline" disabled={!vault.current} onClick={()=>void review()}>Review recent entries{count?' ('+count+')':''}</button>
  </div>
  {!ready?<p role="status" className="p-3 text-sm text-slate-600">Opening workspace…</p>:
   <ResumeContext.Provider key={navigation.tab} value={{tab:navigation.tab,journal:navigation.enabled&&journalReady?journal.current:null,initial:navigation.enabled&&initial.current?.tab===navigation.tab?initial.current.form:null}}>
    {children}
   </ResumeContext.Provider>}
  {items&&<div className="fixed inset-0 z-[9999] grid place-items-center bg-slate-950/50 p-4" onKeyDown={e=>{if(e.key==='Escape')setItems(null);}}>
   <section role="dialog" aria-modal="true" aria-label="Recent entries" className="w-full max-w-xl max-h-[85vh] overflow-auto rounded-xl bg-white p-5 text-slate-900 shadow-xl">
    <header className="flex justify-between"><h2 className="font-bold">Recent entries</h2><button autoFocus type="button" onClick={()=>setItems(null)}>Close</button></header>
    <p className="my-3 text-sm">Last seven days on this device. These are working copies, including entries you may have submitted or discarded. Check your records before re-entering anything. Nothing here posts a transaction.</p>
    {!items.length&&<p>No recovery copies for this account and shop.</p>}
    {items.map(item=><details key={item.slot} className="border-t py-3 text-sm"><summary className="cursor-pointer font-semibold">{item.title}{item.at?' · '+new Date(item.at).toLocaleString():''}</summary>
     {item.at>0&&<><ReadValues data={item.fields}/>
     <button type="button" className="mt-3 text-red-700 underline" onClick={()=>{if(window.confirm('Remove this working copy only? Saved business records will not change.')){try{vault.current?.remove(item.slot);void review();}catch{fail();}}}}>Remove recovery copy</button></>}
    </details>)}
   </section>
  </div>}
 </Context.Provider>;
}
