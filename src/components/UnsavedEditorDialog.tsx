import React,{useEffect,useId,useRef} from 'react';
import {createPortal} from 'react-dom';
import {AlertTriangle} from 'lucide-react';

export type UnsavedEditorDecision='save'|'discard'|'stay';

/** A reusable decision dialog. The editor owns validation, persistence and
 * navigation; closing or pressing Escape never saves or discards changes. */
export function UnsavedEditorDialog({title,onDecision,description='You have unsaved changes. Save and close this editor, discard the changes to continue, or keep editing.',saveLabel='Save and close'}:{title:string;onDecision:(choice:UnsavedEditorDecision)=>void;description?:string;saveLabel?:string}){
 const ref=useRef<HTMLDialogElement>(null),titleId=useId(),descriptionId=useId();
 useEffect(()=>{
  const dialog=ref.current;
  if(!dialog)return;
  const prior=document.activeElement instanceof HTMLElement?document.activeElement:null;
  dialog.showModal();
  return ()=>{if(dialog.open)dialog.close();if(prior?.isConnected)prior.focus();};
 },[]);
 return createPortal(<dialog ref={ref} aria-labelledby={titleId} aria-describedby={descriptionId}
  onCancel={e=>{e.preventDefault();onDecision('stay');}}
  className="m-auto w-[min(92vw,480px)] max-h-[90dvh] overflow-auto rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-950/65">
  <header className="flex items-center gap-3 bg-slate-50 border-b border-slate-200 px-4 py-3 text-slate-900">
   <AlertTriangle aria-hidden="true" className="h-6 w-6 shrink-0 text-amber-800"/>
   <h2 id={titleId} className="text-lg font-bold">{title}</h2>
  </header>
  <p id={descriptionId} className="px-5 py-4 text-sm text-slate-700">{description}</p>
  <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-4">
   <button autoFocus type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold" onClick={()=>onDecision('stay')}>Keep editing</button>
   <button type="button" className="rounded-lg border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-700" onClick={()=>onDecision('discard')}>Don't save</button>
   <button type="button" className="rounded-lg bg-[#182a45] px-4 py-2 text-sm font-bold text-white" onClick={()=>onDecision('save')}>{saveLabel}</button>
  </footer>
 </dialog>,document.body);
}
