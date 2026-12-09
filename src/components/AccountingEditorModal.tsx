import React,{useEffect,useRef,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {EditorDialogFrame} from './EditorDialogFrame';

/** Shared accounting modal. Financial admission and discard decisions remain
 * with the caller; Escape and the header close use the same guarded action. */
export function AccountingEditorModal({title,subtitle,closeLabel,busy=false,compact=true,onClose,children}:{title:string;subtitle:string;closeLabel:string;busy?:boolean;compact?:boolean;onClose:()=>void;children:ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  const dialog=ref.current;if(!dialog)return;
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
  dialog.showModal();
  return()=>{if(dialog.open)dialog.close();if(previous?.isConnected)previous.focus();};
 },[]);
 return createPortal(<dialog ref={ref} aria-label={title} onCancel={event=>{event.preventDefault();if(!busy)onClose();}} className={'m-auto max-h-[94dvh] overflow-visible rounded-2xl bg-transparent p-0 backdrop:bg-slate-950/65 '+(compact?'w-[min(96vw,36rem)]':'w-[min(96vw,56rem)]')}>
  <EditorDialogFrame title={title} subtitle={subtitle} section="Accounting" closeLabel={closeLabel} busy={busy} compact={compact} onClose={onClose}>{children}</EditorDialogFrame>
 </dialog>,document.body);
}
