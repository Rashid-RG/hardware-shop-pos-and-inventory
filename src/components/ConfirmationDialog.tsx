import React,{useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AlertTriangle} from 'lucide-react';

export type ConfirmationRequest = {
 title:string;
 message:string;
 confirmLabel:string;
 cancelLabel?:string;
 facts?:readonly {label:string;value:string}[];
 destructive?:boolean;
};

/** One explicit decision at a time; cancel, Escape and component teardown never approve. */
export function useConfirmationDialog(){
 const [request,setRequest]=useState<ConfirmationRequest|null>(null);
 const pending=useRef<((approved:boolean)=>void)|null>(null);
 const ask=(next:ConfirmationRequest):Promise<boolean>=>{
  if(pending.current)return Promise.resolve(false);
  return new Promise(resolve=>{pending.current=resolve;setRequest(next);});
 };
 const settle=(approved:boolean)=>{
  const resolve=pending.current;
  pending.current=null;setRequest(null);resolve?.(approved);
 };
 useEffect(()=>{
  const pause=()=>{if(pending.current)settle(false);};
  window.addEventListener('ars-writes-paused',pause);
  return ()=>window.removeEventListener('ars-writes-paused',pause);
 },[]);
 useEffect(()=>()=>{const resolve=pending.current;pending.current=null;resolve?.(false);},[]);
 return {request,ask,settle};
}

export function ConfirmationDialog({request,onDecision}:{request:ConfirmationRequest;onDecision:(approved:boolean)=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 const titleId=useId(),descriptionId=useId();
 useEffect(()=>{
  const dialog=ref.current;
  if(!dialog)return;
  const prior=document.activeElement instanceof HTMLElement?document.activeElement:null;
  dialog.showModal();
  return ()=>{if(dialog.open)dialog.close();if(prior?.isConnected)prior.focus();};
 },[]);
 return createPortal(<dialog ref={ref} aria-labelledby={titleId} aria-describedby={descriptionId}
  onCancel={event=>{event.preventDefault();onDecision(false);}}
  className="m-auto w-[min(92vw,480px)] max-h-[90dvh] overflow-auto rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-950/65">
  <header className="flex items-center gap-3 bg-slate-50 border-b border-slate-200 px-4 py-3 text-slate-900">
   <AlertTriangle className="h-6 w-6 shrink-0 text-amber-800" aria-hidden="true"/>
   <div><p className="text-xs font-semibold text-amber-800">RS Nextward ERP</p><h2 id={titleId} className="text-lg font-bold">{request.title}</h2></div>
  </header>
  <div className="space-y-3 p-4"><p id={descriptionId} className="text-sm leading-relaxed text-slate-700">{request.message}</p>
   {request.facts?.length?<dl className="rounded-xl bg-slate-50 p-3 text-sm">{request.facts.map(fact=><div key={fact.label} className="flex justify-between gap-3 py-1"><dt className="text-slate-600">{fact.label}</dt><dd className="text-right font-semibold text-slate-900">{fact.value}</dd></div>)}</dl>:null}
  </div>
  <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-4">
   <button autoFocus type="button" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold" onClick={()=>onDecision(false)}>{request.cancelLabel||'Cancel'}</button>
   <button type="button" className={'rounded-lg px-4 py-2 text-sm font-bold '+(request.destructive?'bg-rose-700 text-white':'bg-amber-400 text-slate-900')} onClick={()=>onDecision(true)}>{request.confirmLabel}</button>
  </footer>
 </dialog>,document.body);
}
