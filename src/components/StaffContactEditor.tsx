import {useWorkCopy} from './WorkRecovery';
import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {EditorDialogFrame} from './EditorDialogFrame';
import {UnsavedEditorDialog,type UnsavedEditorDecision} from './UnsavedEditorDialog';
import type {Employee} from '../types';

export type StaffContact=Pick<Employee,'name'|'phone'|'email'>;
export type StaffContactUpdate={shopId:string;expected:StaffContact;details:StaffContact};
const fields=[['name','Staff full name',160,true,'text'],['phone','Phone number',80,false,'tel'],['email','Contact email',200,false,'email']] as const;
const snapshot=(s:Employee):StaffContact=>({name:s.name??'',phone:s.phone??'',email:s.email??''});

export function StaffContactEditor({employee,shopId,onSave,onClose}:{employee:Employee;shopId:string;onSave:(id:string,update:StaffContactUpdate)=>Promise<void>;onClose:()=>void}){
 const [original]=useState(()=>snapshot(employee)),[details,setDetails]=useState(()=>snapshot(employee));
 const [busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState('');
  const finishStaffContactDraft=useWorkCopy('Staff contact',true,{details,id:employee.id,original},d=>{
    if(d.id!==employee.id||stale||JSON.stringify(original)!==JSON.stringify(d.original))return false;
    setDetails(d.details);
  });

 const lock=useRef(false);
 const dirty=fields.some(([key])=>details[key]!==original[key]);
 const stale=employee.shopId!==shopId||fields.some(([key])=>snapshot(employee)[key]!==original[key]);
 const requestClose=()=>{if(lock.current||busy||confirm)return;if(dirty)setConfirm(true);else onClose();};
 const settle=(choice:UnsavedEditorDecision)=>{
  setConfirm(false);
  if(choice==='stay'||lock.current)return;
  if(choice==='discard'){finishStaffContactDraft();onClose();return;}
  requestAnimationFrame(()=>{const form=document.getElementById('ars-staff-contact-editor');if(form instanceof HTMLFormElement&&!lock.current)form.requestSubmit();});
 };
 useEffect(()=>{
  if(busy||confirm)return;
  const handler=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented)return;if(event.target instanceof HTMLElement&&event.target.closest('dialog[open]'))return;event.preventDefault();requestClose();};
  document.addEventListener('keydown',handler);return ()=>document.removeEventListener('keydown',handler);
 });
 const save=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(lock.current||busy||confirm||stale||!dirty)return;
  if(!details.name.trim()){setError('Enter the staff member name.');return;}
  lock.current=true;setBusy(true);setError('');
  try{await onSave(employee.id,{shopId,expected:original,details});finishStaffContactDraft();onClose();}
  catch(error){setError(error instanceof Error?error.message:'Staff edit not confirmed. Reload before editing again.');}
  finally{lock.current=false;setBusy(false);}
 };
 return <>{createPortal(<div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-3">
  <EditorDialogFrame compact title="Edit staff details" subtitle="Contact information only. Salary, attendance, role and login account remain unchanged." section="Staff directory" closeLabel="Close staff editor" busy={busy} onClose={requestClose}>
   <form id="ars-staff-contact-editor" onSubmit={save} className="min-h-0 flex flex-1 flex-col text-sm">
    <fieldset disabled={busy||stale} className="min-h-0 flex-1 overflow-y-auto overscroll-contain grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
     {fields.map(([key,label,max,required,inputType])=><label key={key} className={'block font-semibold text-slate-700 '+(key==='name'?'sm:col-span-2':'')}>{label}{required?' *':''}<input type={inputType} required={required} maxLength={max} value={details[key]} onChange={e=>setDetails(old=>({...old,[key]:e.target.value}))} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"/></label>)}
     {stale&&<p role="alert" className="sm:col-span-2 text-sm text-amber-800">Staff details changed. Close this editor and review the current staff profile before editing again.</p>}
     {error&&<p role="alert" className="sm:col-span-2 text-sm text-rose-700">{error}</p>}
    </fieldset>
    <footer className="shrink-0 border-t border-slate-200 bg-white p-4 flex flex-wrap justify-end gap-2"><p role="status" className="w-full text-xs text-slate-600">{dirty?'Unsaved changes':'No unsaved changes'}</p><button type="button" disabled={busy} onClick={requestClose} className="rounded-lg border px-4 py-2">Cancel</button><button type="submit" disabled={busy||stale||!dirty} className="rounded-lg bg-[#182a45] px-4 py-2 font-semibold text-white disabled:opacity-40">{busy?'Saving…':'Save changes'}</button></footer>
   </form>
  </EditorDialogFrame></div>,document.body)}
  {confirm&&<UnsavedEditorDialog title="Save staff changes?" onDecision={settle}/>}
 </>;
}
