// An encrypted bookmark only. Never use it as a request, permission, or receipt.
import {workSnapshot} from './workRecovery.mjs';
const excluded=new Set(['db-admin','software-update','backup-recovery']);
export function resumeTarget(item,allowed){
 const tab=item?.fields?.tab;
 if(!item||!Number.isSafeInteger(item.at)||item.at<=0||item.at>Date.now()+60000||item.fields?.schema!==1||
    typeof tab!=='string'||excluded.has(tab)||!allowed.includes(tab))return null;
 return {tab,form:item.fields.form??null};
}
export function createResumeJournal(vault,failed){
 let pending=0,closed=false,last,currentTab,editing=false;
 const slot='foreground';
 function clear(){
  last=undefined;editing=false;
  try{vault.remove(slot);return true;}catch{failed();return false;}
 }
 return {
  busy:()=>pending>0,
  async read(allowed){return resumeTarget((await vault.list()).find(r=>r.slot===slot),allowed);},
  stop(){closed=true;clear();},
  enter(tab){if(currentTab!==tab)void this.save(tab);},
  invalidate:clear,
  async save(tab,form=null){
   if(closed)return;
   const switching=tab!==currentTab;currentTab=tab;
   if(excluded.has(tab)){clear();return;}
   const data={schema:1,tab,form};
   let raw;
   try{raw=workSnapshot(data);}catch{clear();failed();return;}
   if(last===raw)return;
   // A closed form or a checkout must never be replaced by a late encryption.
   // Keep the previous encrypted revision until the next edit is durable.
   // Leaving the editor, switching screens and submissions invalidate now.
   if((switching||!editing||!form)&&!clear())return;
   editing=!!form;
   last=raw;pending++;
   try{await vault.put(slot,'Workspace',JSON.parse(raw));}
   catch{if(last===raw){last=undefined;failed();}}
   finally{pending--;}
  }
 };
}
export function isWorkspaceRefresh(event){
 return !event.defaultPrevented&&!event.altKey&&!event.shiftKey&&!event.isComposing&&
   ((event.key==='F5'&&!event.ctrlKey&&!event.metaKey)||(!!(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='r'));
}
export function canResumeInvoice(bookmark,invoice,options){
 return !!invoice && !!bookmark && typeof bookmark.revision==='string' && !!bookmark.revision && bookmark.revision===invoice.revision &&
   !options.pending && !options.touched && !options.conflict && !options.busy;
}
