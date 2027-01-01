import React,{createContext,useContext,useLayoutEffect,useRef,useState} from 'react';
import {openVault,workSnapshot} from '../utils/workRecovery.mjs';
import {isEmptyImportEstimate} from '../utils/importLandedCost';
import {createResumeJournal} from '../utils/workspaceResume.mjs';
import {ResumeContext} from './WorkspaceResume';
import {desktopCloseBridge} from '../utils/desktopCloseBridge.mjs';

type Vault=Awaited<ReturnType<typeof openVault>>;
type Item={title:string;slot:string;at:number;fields:Record<string,unknown>};
type Copies={
 write:(slot:string,title:string,fields:Record<string,unknown>)=>void;
 retire:(slot:string)=>void; focus:(slot:string)=>void;
 isRetired:(slot:string)=>boolean; incoming:()=>Item|null; claim:(slot:string)=>void;
};
const Context=createContext<Copies|null>(null);
type Restore<T>=(fields:T)=>boolean|void;
// A nested editor may only mount after its authorized parent loads its records.
// Retry while loading, and let the actual editor claim the slot exactly once.
export function useDraftParent(title:string,open:(fields:Item['fields'])=>boolean){
 const ctx=useContext(Context),opened=useRef('');
 React.useEffect(()=>{
  const item=ctx?.incoming();
  if(item?.title===title&&opened.current!==item.slot&&open(item.fields))opened.current=item.slot;
 });
}
// A successful handler owns exactly the revision it submitted. Never treat
// unmount, a failed request or a refresh of the shop data as a receipt.
export function useWorkCopy<T extends Record<string,unknown>>(title:string,active:boolean,fields:T,restore?:Restore<T>,hold=false,dirty?:boolean){
 const ctx=useContext(Context);
 const ref=useRef({slot:'',last:'',base:'',reset:false,edited:false});
 const state=ref.current;
 let value='';
 try{value=workSnapshot(fields);}catch{}
 const submitted=state.slot;
 const finish=()=>{
  if(!state.slot||submitted!==state.slot||state.last!==value)return;
  ctx?.retire(state.slot);
  state.slot='';state.reset=true;state.edited=false;
 };
 useLayoutEffect(()=>{
  if(!ctx)return;
  const incoming=ctx.incoming();
  if(incoming?.title===title&&!state.edited&&!hold){
   if(restore){
    if(restore(incoming.fields as T)===false)return;
   }else if(!active)return; // The screen's existing validated resume handler opens it.
   ctx.claim(incoming.slot);
   state.slot=incoming.slot;
   // Primary forms already display the restored values at claim time.
   // Reverting a subsequent keystroke must not discard that unsaved work.
   state.base=restore&&active?value:'';state.last=workSnapshot(incoming.fields);
   state.edited=true;state.reset=false;
   ctx.focus(state.slot);
   return;
  }
  if(!active){
   if(state.slot&&!hold)ctx.retire(state.slot);
   if(!hold)Object.assign(state,{slot:'',last:'',base:'',reset:false,edited:false});
   return;
  }
  if(!value){ctx.write('',title,{});return;}
  if(dirty===false&&!hold){
   if(state.slot)ctx.retire(state.slot);
   Object.assign(state,{slot:'',last:value,base:value,reset:false,edited:false});return;
  }
  if(!state.last||state.reset){
   state.base=state.last=value;state.reset=false;return;
  }
  if(hold||state.last===value)return;
  state.last=value;
  if(value===state.base){
   if(state.slot)ctx.retire(state.slot);
   state.slot='';state.edited=false;return;
  }
  if(!state.slot||ctx.isRetired(state.slot)){
   try{state.slot=crypto.randomUUID();}catch{ctx.write('',title,{});return;}
   state.slot='edit-'+state.slot;
  }
  state.edited=true;
  ctx.write(state.slot,title,JSON.parse(value));
  ctx.focus(state.slot);
 });
 return finish;
}
function ReadValues({data}:{data:unknown}):React.ReactElement{
 if(data==null||data==='')return <span>—</span>;
 if(typeof data!=='object')return <span className="whitespace-pre-wrap break-words">{String(data)}</span>;
 return <dl className="space-y-1">{Object.entries(data).map(([k,v])=><div key={k} className="border-l pl-3"><dt className="text-xs text-slate-500">{Array.isArray(data)?'Line '+(Number(k)+1):k.replace(/([A-Z])/g,' $1')}</dt><dd><ReadValues data={v}/></dd></div>)}</dl>;
}
type Navigation={tab:string;allowed:string[];enabled:boolean;select:(tab:string)=>void};
export function WorkRecovery({token,shop,children,drive,navigation,billingPaused=false}:{billingPaused?:boolean;navigation:Navigation;drive?:React.ReactNode;token:string;shop:string;children:React.ReactNode;key?:string}){
 const [items,setItems]=useState<Item[]|null>(null);
 const vault=useRef<Vault|null>(null),pending=useRef(new Map<string,{title:string;fields:Record<string,unknown>}>()),running=useRef(0),live=useRef(true);
 const [count,setCount]=useState(0),[saving,setSaving]=useState(false);
 const removals=useRef(new Map<string,Promise<boolean>>()),removing=useRef(new Set<string>());
 const updateSaving=()=>{if(live.current)setSaving(pending.current.size>0||running.current>0||removals.current.size>0||removing.current.size>0);};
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
 const deferredFocus=useRef<{tab:string;slot:string}|null>(null);
 useLayoutEffect(()=>{
  current.current=navigation;
  if(!navigation.enabled||!ready||!journalReady||!journal.current)return;
  if(lastTab.current!==navigation.tab){
   initial.current=null;original.current=null;
   lastTab.current=navigation.tab;
   journal.current.enter(navigation.tab);
  }
 },[navigation,ready,journalReady]);
 const slots=useRef(new Set<string>());
 const original=useRef<Item|null>(null);
 const retired=useRef(new Set<string>());
 const [older,setOlder]=useState(false),[showOlder,setShowOlder]=useState(false);
 const inList=(item:Item)=>item.at>0&&item.slot.startsWith('edit-');
 // Keep pre-update currency-only copies in storage until their normal expiry.
 const emptyPlanner=(item:Item)=>inList(item)&&item.title==='Import estimate'&&item.fields&&isEmptyImportEstimate(item.fields);
 const index=(list:Item[])=>{
  const known=list.filter(row=>!retired.current.has(row.slot)&&!emptyPlanner(row));
  setOlder(known.some(row=>!inList(row)));
  for(const item of known)if(inList(item))slots.current.add(item.slot);
  setCount(slots.current.size);
  return known;
 };
 const flushRemoval=async(slot:string)=>{
  const bound=vault.current,job=removals.current.get(slot);
  if(!bound||!job||removing.current.has(slot)||!live.current)return;
  removing.current.add(slot);updateSaving();
  try{
   // remove() invalidates any in-flight encryption before its durable delete.
   const [,cleared]=await Promise.all([bound.remove(slot),job]);
   if(!cleared)throw Error('Recovery bookmark not cleared');
   if(vault.current!==bound||removals.current.get(slot)!==job)return;
   removals.current.delete(slot);slots.current.delete(slot);
   if(live.current){
    setCount(slots.current.size);
    setItems(old=>old?.filter(item=>item.slot!==slot)??null);
   }
  }catch{fail();}finally{removing.current.delete(slot);updateSaving();}
 };
 const retire=(slot:string)=>{
  if(!slot||retired.current.has(slot))return;
  retired.current.add(slot);
  if(deferredFocus.current?.slot===slot)deferredFocus.current=null;
  pending.current.delete(slot);
  if(original.current?.slot===slot){original.current=null;initial.current=null;}
  const cleared=journal.current?.retire(slot)??Promise.resolve(true);
  removals.current.set(slot,cleared);updateSaving();void flushRemoval(slot);
 };
 const [failed,setFailed]=useState(false);
 const fail=()=>{if(live.current){setFailed(true);}};
 const flush=async()=>{
  const bound=vault.current;
  if(!bound||running.current||!live.current)return;
  running.current++;updateSaving();
  try{
   while(pending.current.size&&live.current&&vault.current===bound){
    const [slot,job]=pending.current.entries().next().value!;
    const stored=await bound.put(slot,job.title,job.fields);
    if(vault.current!==bound)return;
    // Counting an entry is a user-visible durability acknowledgement. Wait
    // for both the encrypted draft and its foreground bookmark to settle.
    const bookmarked=await (journal.current?.settled()??Promise.resolve(true));
    if(!bookmarked){fail();return;}
    if(vault.current!==bound)return;
    if(!stored||retired.current.has(slot)){
     if(pending.current.get(slot)===job)pending.current.delete(slot);
     continue;
    }
    slots.current.add(slot);
    if(live.current)setCount(slots.current.size);
    if(pending.current.get(slot)===job)pending.current.delete(slot);
   }

  }catch{fail();}finally{running.current--;updateSaving();}
 };
 const save:Copies['write']=(slot,title,fields)=>{
  if(!slot){fail();return;}
  pending.current.set(slot,{title,fields});updateSaving();void flush();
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
  const stopRestore=()=>{initial.current=null;original.current=null;};
  const forget=()=>{stopRestore();deferredFocus.current=null;opened.current=true;journal.current?.stop();};
  const invalidate=(event:Event)=>{
   stopRestore();deferredFocus.current=null;
   const active=journal.current;
   if(active){
    const cleared=active.invalidate();
    (event as CustomEvent<{waitUntil?:(work:Promise<boolean>)=>void}>).detail?.waitUntil?.(cleared);
    void active.save(current.current.tab);
   }
  };
  // A slow lookup must never overwrite a new edit.
  window.addEventListener('input',stopRestore,true);
  window.addEventListener('pointerdown',stopRestore,true);
  window.addEventListener('ars:logout',forget);
  window.addEventListener('ars:before-write',invalidate);
  let off=()=>{};
  try{off=desktopCloseBridge().registerBlocker(()=>pending.current.size>0||running.current>0||removals.current.size>0||removing.current.size>0||!!journal.current?.busy());}catch{fail();}
  async function unlock(){
   try{
    if(!shop||!token)throw Error();
    const r=await fetch('/api/work-recovery/key',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),headers:{Authorization:'Bearer '+token,'X-Shop-Id':shop}});
    if(!r.ok)throw Error();
    const secret=(await r.json()).key;
    const v=await openVault(secret,localStorage);
    if(controller.signal.aborted)return;
    setFailed(false);
    if(!journal.current){
     try{
      const next=createResumeJournal(await openVault(secret,localStorage,true),fail);
      const saved=restoreOnLaunch.current&&!opened.current&&current.current.enabled
        ?await next.read(current.current.allowed):null;
      if(controller.signal.aborted)return;
      journal.current=next;
      const deferred=deferredFocus.current;
      deferredFocus.current=null;
      if(deferred&&current.current.enabled&&deferred.tab===current.current.tab)void next.focus(deferred.tab,deferred.slot);
      // Even if the loading timer has already exposed an editor, publish
      // the journal and capture its current values without late navigation.
      setJournalReady(true);
      const nav=current.current;
      if(!opened.current&&nav.enabled&&saved&&nav.tab===originalTab.current&&nav.allowed.includes(saved.tab)){
       if(saved.focus){
        const row=(await v.list(true)).find(item=>item.slot===saved.focus&&inList(item));
        if(controller.signal.aborted)return;
        if(row&&!opened.current){
         if(!emptyPlanner(row))original.current=row;
        }
        else saved.form=null;
       }
       if(!opened.current&&current.current.tab===originalTab.current&&current.current.enabled){
        initial.current=saved;lastTab.current=saved.tab;nav.select(saved.tab);
       }
      }
     }catch{if(!controller.signal.aborted)fail();}
    }
    if(controller.signal.aborted)return;
    vault.current=v;window.clearTimeout(timer);finish();
    if(attempt>0&&journal.current&&!(await journal.current.retry()))fail();
    // Retry incomplete retirements without rearming a completed editor.
    for(const [slot,job] of removals.current){
     if(!(await job))removals.current.set(slot,journal.current?.settled()??Promise.resolve(false));
     await flushRemoval(slot);
    }
    if(pending.current.size)await flush();
    const list=await v.list(true);if(!controller.signal.aborted){index(list);}
   }catch{if(!controller.signal.aborted){window.clearTimeout(timer);finish();fail();}}
  }
  void unlock();
  return ()=>{controller.abort();window.clearTimeout(timer);
   window.removeEventListener('input',stopRestore,true);
   window.removeEventListener('pointerdown',stopRestore,true);
   window.removeEventListener('ars:logout',forget);
   window.removeEventListener('ars:before-write',invalidate);
   off();live.current=false;vault.current=null;};
 },[attempt,shop,token]);
 const review=async(legacy=false)=>{try{
  if(!vault.current)return;
  const list=await vault.current.list(true);
  if(live.current){
   slots.current.clear();
   const known=index(list);
   setShowOlder(legacy);
   setItems(known.filter(row=>inList(row)!==legacy));
  }
 }catch{fail();}};
 return <Context.Provider value={{
  write:save,retire,
  isRetired:slot=>retired.current.has(slot),
  focus:slot=>{
   if(!navigation.enabled)return;
   if(journal.current)void journal.current.focus(navigation.tab,slot);
   else deferredFocus.current={tab:navigation.tab,slot};
  },
  incoming:()=>navigation.enabled&&initial.current?.tab===navigation.tab?original.current:null,
  claim:slot=>{if(original.current?.slot===slot)original.current=null;}
 }}>
  {(drive||failed||saving||count>0||(older&&navigation.tab==='backup-recovery'))&&<div className="ars-status-row mb-1 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs">
   {drive}
   {saving&&!failed&&<span role="status">Saving recovery changes…</span>}
   {failed&&<span role="alert" className="text-red-800">Draft recovery unavailable. Keep this form open and check storage and connection.</span>}
   {failed&&<button type="button" className="underline" onClick={()=>setAttempt(n=>n+1)}>Retry</button>}
   {failed&&pending.current.size>0&&<button type="button" className="underline" onClick={()=>{if(!running.current&&window.confirm('Abandon unsaved recovery copies? This will not submit or delete business records.')){pending.current.clear();setFailed(false);updateSaving();}}}>Abandon unsaved copies</button>}
   {count>0&&<button type="button" className="font-semibold underline" disabled={saving} onClick={()=>void review()}>Unfinished entries ({count})</button>}
   {older&&navigation.tab==='backup-recovery'&&<button type="button" className="underline" disabled={saving} onClick={()=>void review(true)}>Older copies with unknown status</button>}
  </div>}
  {!ready?<p role="status" className="p-3 text-sm text-slate-600">Opening workspace…</p>:
   <ResumeContext.Provider key={navigation.tab} value={{tab:navigation.tab,journal:navigation.enabled&&journalReady?journal.current:null,initial:navigation.enabled&&initial.current?.tab===navigation.tab?initial.current.form:null}}>
    {children}
   </ResumeContext.Provider>}
  {items&&<div className="fixed inset-0 z-[9999] grid place-items-center bg-slate-950/50 p-4" onKeyDown={e=>{if(e.key==='Escape')setItems(null);}}>
   <section role="dialog" aria-modal="true" aria-labelledby="draft-list-title" className="w-full max-w-xl max-h-[85dvh] overflow-auto rounded-xl bg-white px-5 pb-4 text-slate-900 shadow-xl">
    <header className="sticky top-0 flex items-center justify-between gap-3 border-b bg-white py-3"><h2 id="draft-list-title" className="font-bold">{showOlder?'Older copies':'Unfinished entries'}</h2><button autoFocus type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold" onClick={()=>setItems(null)}>Close</button></header>
    <p className="my-3 text-sm">{showOlder?'These older copies may already be saved or discarded.':'These drafts stay on this device for seven days. Expand an entry to review it.'} Check your records before re-entering details if a save was interrupted. Viewing a copy never submits it.</p>
    {!items.length&&<p>No recovery copies for this account and shop.</p>}
    {items.map(item=><details key={item.slot} className="border-t py-3 text-sm"><summary className="cursor-pointer font-semibold">{item.title}{item.at?' · '+new Date(item.at).toLocaleString():''}</summary>
     {item.at>0&&<><ReadValues data={item.fields}/>
     <button type="button" className="mt-3 text-red-700 underline" onClick={()=>{if(window.confirm('Remove this working copy only? Saved business records will not change.')){try{retire(item.slot);}catch{fail();}}}}>Remove recovery copy</button></>}
    </details>)}
   </section>
  </div>}
 </Context.Provider>;
}

